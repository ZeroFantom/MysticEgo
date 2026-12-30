"""Private, single-writer archive for a trusted Audit media worker on Linux.

Call with the principal and source permissions resolved by the host. Never expose
these parameters as client claims. The worker owns a dedicated private directory.
"""
import fcntl
import hashlib
import json
import os
import re
import secrets
import shutil
import sqlite3
import stat
import subprocess
import time
from contextlib import contextmanager
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path


class Denied(Exception):
    """No access, expired grant or missing media. Do not distinguish for a viewer."""


class Capacity(Exception):
    """Recording quota, account quota or free space would be exceeded."""


class InvalidMedia(Exception):
    """Incomplete or unsupported source, or a failed cut."""


@dataclass(frozen=True)
class Rights:
    """Snapshot from the source authority. Refresh on each access."""
    owner: str
    source: str
    can_record: bool = False
    can_share: bool = False


def positive(value, limit):
    if type(value) is not int or not 1 <= value <= limit:
        raise ValueError("out of range")
    return value


def check_permission(resolve, owner, source, sharing=False):
    grant = resolve(owner, source)
    if (not isinstance(grant, Rights) or grant.owner != owner or grant.source != source
            or grant.can_record is not True or (sharing and grant.can_share is not True)):
        raise Denied()
    return grant


def probe(path, container, *, with_rate=False):
    """Require one H.264 and one AAC track. Bound decode and reject divergent clocks."""
    try:
        info = subprocess.run(
            ["/usr/bin/ffprobe", "-v", "error", "-protocol_whitelist", "file",
             "-f", container, "-show_entries", "stream=codec_name,start_time,duration,width,height,avg_frame_rate",
             "-of", "json", str(path)], env={}, timeout=15, capture_output=True, check=True,
        )
        tracks = json.loads(info.stdout)["streams"]
        video, audio = sorted(tracks, key=lambda x: x["codec_name"], reverse=True)
        if (video["codec_name"], audio["codec_name"]) != ("h264", "aac"):
            raise InvalidMedia()
        if not (1 <= video["width"] <= 3840 and 1 <= video["height"] <= 2160):
            raise InvalidMedia()
        v, a = [round(float(t["duration"]) * 1000) for t in (video, audio)]
        offset = round(1000 * (float(video["start_time"]) - float(audio["start_time"])))
        if min(v, a) <= 0 or max(abs(offset), abs(offset + v - a)) > 120:
            raise InvalidMedia()
        rate = Fraction(video["avg_frame_rate"])
        if not 1 <= rate <= 120:
            raise InvalidMedia()
        return (v, rate) if with_rate else v
    except (ValueError, KeyError, TypeError, OverflowError, ZeroDivisionError, subprocess.SubprocessError) as error:
        raise InvalidMedia() from error


def cut(source, target, start, duration, available):
    # HLS arrival jitter can make the inferred r_frame_rate 299/12 for a 25 fps
    # source. Use the measured average so a 55-frame clip stays 2200 ms long.
    _, rate = probe(source, "mpegts", with_rate=True)
    # A hard file limit also bounds writes made while the MP4 muxer finalizes.
    command = ["/usr/bin/prlimit", f"--fsize={available}:{available}", "--core=0:0", "--",
               "/usr/bin/ffmpeg", "-nostdin", "-v", "error", "-xerror", "-n",
               "-threads", "1", "-protocol_whitelist", "file", "-f", "mpegts", "-i", str(source),
               "-ss", f"{start / 1000:.3f}", "-t", f"{duration / 1000:.3f}",
               "-map", "0:v:0", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1",
               "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-pix_fmt", "yuv420p",
               "-r", str(rate), "-fps_mode", "cfr", "-c:a", "aac", "-ar", "48000", "-movflags", "+faststart", "-f", "mp4", str(target)]
    try:
        result = subprocess.run(command, env={}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                timeout=120)
    except subprocess.TimeoutExpired as error:
        raise InvalidMedia() from error
    if target.exists() and target.stat().st_size >= available:
        raise Capacity()
    if result.returncode:
        raise InvalidMedia()
    actual = probe(target, "mov")
    if abs(actual - duration) > 1000 / rate + 1:
        raise InvalidMedia()
    return actual


class Archive:
    """Use one instance from a serialized host. Never serve the directory as static files."""
    reserve = 16 * 1024 * 1024

    def __init__(self, folder, resolve, *, account_bytes, now=time.time):
        self.root = Path(folder).absolute()
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        info = self.root.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise PermissionError("dedicated private directory required")
        self.resolve, self.now = resolve, now
        self.limit = positive(account_bytes, 2**40)
        self.active = {}
        self.lock = os.open(self.root, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            index = self.root / "archive.sqlite"
            if index.is_symlink() or (not index.exists() and any(self.root.iterdir())):
                raise PermissionError("use a new empty directory or an existing archive")
            self.db = sqlite3.connect(index)
            self.db.row_factory = sqlite3.Row
            self.db.executescript("""
                PRAGMA foreign_keys=ON;
                CREATE TABLE IF NOT EXISTS media(
                    id TEXT PRIMARY KEY, parent TEXT REFERENCES media(id) ON DELETE CASCADE,
                    owner TEXT NOT NULL, source TEXT NOT NULL, expires INTEGER NOT NULL,
                    quota INTEGER NOT NULL, sharable INTEGER NOT NULL,
                    size INTEGER NOT NULL, duration_ms INTEGER NOT NULL);
                CREATE INDEX IF NOT EXISTS by_owner ON media(owner, parent);
                CREATE TABLE IF NOT EXISTS passes(
                    media TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
                    digest BLOB NOT NULL, expires INTEGER NOT NULL);
            """)
            self.sweep()
            # Crash recovery: files are renamed before insertion and removed after commit.
            known = {self._path(row).name for row in self.db.execute("SELECT * FROM media")}
            for path in self.root.iterdir():
                if re.fullmatch(r"[a-f0-9]{32}\.(part|ts|mp4)", path.name) and path.name not in known:
                    path.unlink()
        except BaseException:
            if hasattr(self, "db"):
                self.db.close()
            os.close(self.lock)
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.db.close()
        os.close(self.lock)

    def _path(self, row):
        return self.root / (row["id"] + (".mp4" if row["parent"] else ".ts"))

    def _remove(self, key):
        files = [self._path(row) for row in self.db.execute(
            "SELECT * FROM media WHERE id=? OR parent=?", (key, key))]
        with self.db:
            self.db.execute("DELETE FROM media WHERE id=?", (key,))
        for path in files:
            path.unlink(missing_ok=True)

    def sweep(self):
        now = self.now()
        for row in self.db.execute("SELECT id FROM media WHERE parent IS NULL AND expires<=?", (now,)).fetchall():
            self._remove(row["id"])
        with self.db:
            self.db.execute("DELETE FROM passes WHERE expires<=?", (now,))

    def _room(self, owner, budget):
        used, = self.db.execute("SELECT coalesce(sum(size),0) FROM media WHERE owner=?", (owner,)).fetchone()
        room = min(self.limit - used, budget, shutil.disk_usage(self.root).free - self.reserve)
        if room < 1:
            raise Capacity()
        return room

    def _save(self, row, tmp, duration):
        if self.now() >= row["expires"]:
            raise Denied()
        row.update(size=tmp.stat().st_size, duration_ms=duration)
        final = self._path(row)
        tmp.replace(final)
        try:
            with self.db:
                self.db.execute("""INSERT INTO media VALUES
                    (:id,:parent,:owner,:source,:expires,:quota,:sharable,:size,:duration_ms)""", row)
        except BaseException:
            final.unlink(missing_ok=True)
            raise
        return row["id"]

    @contextmanager
    def record(self, owner, source, *, consent, keep_seconds, quota_bytes, allow_sharing=False):
        if (consent is not True or type(allow_sharing) is not bool
                or not owner or not source or owner in self.active):
            raise Denied()
        rights = check_permission(self.resolve, owner, source, allow_sharing)
        self.sweep()
        quota = positive(quota_bytes, self.limit)
        self._room(owner, quota)
        key = secrets.token_hex(16)
        tmp = self.root / (key + ".part")
        row = dict(id=key, parent=None, owner=owner, source=source,
                   expires=int(self.now()) + positive(keep_seconds, 30 * 86400),
                   quota=quota, sharable=allow_sharing is True and rights.can_share)
        self.active[owner] = source
        try:
            with tmp.open("xb", buffering=0) as target:
                def append(segment):
                    if (not segment or len(segment) > 4 * 1024 * 1024 or len(segment) % 188
                            or segment[0] != 0x47):
                        raise InvalidMedia()
                    check_permission(self.resolve, owner, source)
                    if self.now() >= row["expires"]:
                        raise Denied()
                    if len(segment) > self._room(owner, quota - target.tell()):
                        raise Capacity()
                    if target.write(segment) != len(segment):
                        raise Capacity()

                yield key, append
                os.fsync(target.fileno())
            duration = probe(tmp, "mpegts")
            check_permission(self.resolve, owner, source, row["sharable"])
            self._save(row, tmp, duration)
        finally:
            del self.active[owner]
            tmp.unlink(missing_ok=True)

    def recording(self, owner, source):
        return owner in self.active and self.active[owner] == source

    def library(self, owner):
        self.sweep()
        rows = self.db.execute("""SELECT m.*, p.expires AS shared_until FROM media m
                                  LEFT JOIN passes p ON p.media=m.id WHERE owner=? ORDER BY m.rowid""", (owner,))
        return [dict(row) for row in rows]

    def _owned(self, owner, key):
        self.sweep()
        row = self.db.execute("SELECT * FROM media WHERE owner=? AND id=?", (owner, key)).fetchone()
        if row is None:
            raise Denied()
        return dict(row)

    def clip(self, owner, key, *, start_ms, duration_ms):
        row = self._owned(owner, key)
        if row["parent"] or owner in self.active:
            raise Denied()
        if type(start_ms) is not int or start_ms < 0:
            raise ValueError("invalid start")
        positive(duration_ms, min(300000, row["duration_ms"] - start_ms))
        check_permission(self.resolve, owner, row["source"])
        used, = self.db.execute("SELECT sum(size) FROM media WHERE id=? OR parent=?", (key, key)).fetchone()
        available = self._room(owner, row["quota"] - used)
        source = self._path(row)
        row.update(id=secrets.token_hex(16), parent=key)
        tmp = self.root / (row["id"] + ".part")
        try:
            actual = cut(source, tmp, start_ms, duration_ms, available)
            check_permission(self.resolve, owner, row["source"])
            return self._save(row, tmp, actual)
        finally:
            tmp.unlink(missing_ok=True)

    def delete(self, owner, key):
        self._remove(self._owned(owner, key)["id"])

    def share(self, owner, key, *, confirm, ttl_seconds):
        row = self._owned(owner, key)
        if confirm is not True or not row["sharable"]:
            raise Denied()
        check_permission(self.resolve, owner, row["source"], True)
        expires = min(row["expires"], int(self.now()) + positive(ttl_seconds, 86400))
        token = secrets.token_urlsafe(32)
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO passes VALUES(?,?,?)",
                            (key, hashlib.sha256(token.encode()).digest(), expires))
        return token

    def revoke(self, owner, key):
        self._owned(owner, key)
        with self.db:
            self.db.execute("""DELETE FROM passes WHERE media=? OR media IN
                               (SELECT id FROM media WHERE parent=?)""", (key, key))

    def read(self, key, *, owner=None, token=None):
        """Recheck the capability between chunks, including on an already-open download."""
        if (owner is None) == (token is None):
            raise Denied()
        shared = token is not None
        if shared and (not isinstance(token, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{43}", token)):
            raise Denied()
        digest = hashlib.sha256(token.encode()).digest() if shared else None

        def authorize():
            row = self.db.execute("""SELECT m.*, p.digest, p.expires AS deadline FROM media m
                                     LEFT JOIN passes p ON p.media=m.id WHERE m.id=?""", (key,)).fetchone()
            now = self.now()
            if not row or now >= row["expires"]:
                raise Denied()
            if shared:
                if (not row["digest"] or now >= row["deadline"]
                        or not secrets.compare_digest(digest, row["digest"])):
                    raise Denied()
            elif row["owner"] != owner:
                raise Denied()
            check_permission(self.resolve, row["owner"], row["source"], shared)
            return self._path(row)

        self.sweep()
        with authorize().open("rb") as media:
            while chunk := media.read(65536):
                authorize()
                yield chunk
