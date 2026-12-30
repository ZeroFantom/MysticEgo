"""Access, quota and expiry tests run before installing codecs."""
import hashlib
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from loopback_server import CheckFailed
from stream_archive import Archive, Capacity, Denied, InvalidMedia, Rights
from stream_capture import capture, segments

TS = (b'G' + bytes(187)) * 500
OPTIONS = dict(consent=True, quota_bytes=3 * len(TS), keep_seconds=30)


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.clock = 100
        self.grant = Rights("author", "live", True, True)
        self.archive = self.open()
        self.addCleanup(lambda: self.archive.__exit__(None, None, None))
        probe = patch("stream_archive.probe", return_value=4000)
        self.addCleanup(probe.stop)
        probe.start()

    def open(self):
        return Archive(self.root, lambda *_: self.grant, account_bytes=4 * len(TS), now=lambda: self.clock)

    def save(self, **args):
        with self.archive.record("author", "live", **{**OPTIONS, **args}) as (key, write):
            self.assertTrue(self.archive.recording("author", "live"))
            write(TS)
        self.assertFalse(self.archive.recording("author", "live"))
        return key

    def clip(self, key):
        def fake_cut(source, dest, start, duration, available):
            if len(TS) > available:
                raise Capacity()
            dest.write_bytes(TS)
            return duration

        with patch("stream_archive.cut", side_effect=fake_cut):
            return self.archive.clip("author", key, start_ms=120, duration_ms=1200)

    def test_explicit_consent_owner_and_source_permissions(self):
        for consent in (False, None, 1, "true"):
            with self.assertRaises(Denied):
                self.save(consent=consent)
        for rights in (None, Rights("author", "live"), Rights("unknown", "live", True),
                       Rights("author", "other", True)):
            self.grant = rights
            with self.assertRaises(Denied):
                self.save()
        self.grant = Rights("author", "live", True)
        with self.assertRaises(Denied):
            self.save(allow_sharing=True)
        key = self.save()
        self.grant = Rights("author", "live", True, True)
        with self.assertRaises(Denied):
            self.archive.share("author", key, confirm=True, ttl_seconds=1)

    def test_no_access_by_id_or_forged_account(self):
        key = self.save(allow_sharing=True)
        self.assertEqual(self.archive.library("stranger"), [])
        for op in (lambda: self.archive.delete("stranger", key),
                   lambda: self.archive.revoke("stranger", key),
                   lambda: self.archive.share("stranger", key, confirm=True, ttl_seconds=1),
                   lambda: self.archive.share("author", key, confirm=False, ttl_seconds=1),
                   lambda: self.archive.clip("stranger", key, start_ms=40, duration_ms=400),
                   lambda: next(self.archive.read(key, owner="stranger")),
                   lambda: next(self.archive.read(key, token="x" * 43)),
                   lambda: next(self.archive.read(key))):
            with self.assertRaises(Denied):
                op()
        self.assertEqual(b"".join(self.archive.read(key, owner="author")), TS)

    def test_grant_rotation_and_source_revocation(self):
        key = self.save(allow_sharing=True)
        first = self.archive.share("author", key, confirm=True, ttl_seconds=10)
        second = self.archive.share("author", key, confirm=True, ttl_seconds=10)
        self.assertNotIn(second.encode(), (self.root / "archive.sqlite").read_bytes())
        self.assertIn(hashlib.sha256(second.encode()).digest(), (self.root / "archive.sqlite").read_bytes())
        with self.assertRaises(Denied):
            next(self.archive.read(key, token=first))
        download = self.archive.read(key, token=second)
        self.assertEqual(len(next(download)), 65536)
        self.grant = Rights("author", "live", True)
        with self.assertRaises(Denied):
            next(download)
        self.assertEqual(b"".join(self.archive.read(key, owner="author")), TS)

    def test_cut_bounds_and_shared_budget(self):
        key = self.save(quota_bytes=len(TS) * 2)
        for start, duration in ((-1, 200), (0, 0), (3900, 120), (200, 1.5), (True, 1)):
            with self.assertRaises(ValueError):
                self.archive.clip("author", key, start_ms=start, duration_ms=duration)
        child = self.clip(key)
        with self.assertRaises(Denied):
            self.clip(child)
        with self.assertRaises(Capacity):
            self.clip(key)
        self.archive.delete("author", child)
        self.assertTrue(self.clip(key))
        self.save()
        self.save()
        with self.assertRaises(Capacity):
            self.save()

    def test_deletion_and_revocation_cascade(self):
        key = self.save(allow_sharing=True)
        child = self.clip(key)
        token = self.archive.share("author", child, confirm=True, ttl_seconds=120)
        with self.assertRaises(Denied):
            next(self.archive.read(key, token=token))
        download = self.archive.read(child, token=token)
        next(download)
        self.archive.revoke("author", key)
        with self.assertRaises(Denied):
            next(download)
        self.assertEqual(len(self.archive.library("author")), 2)
        self.archive.delete("author", key)
        self.assertEqual(self.archive.library("author"), [])
        self.assertFalse(list(self.root.glob("*.ts")) + list(self.root.glob("*.mp4")))

    def test_expiry_survives_restart_and_cleanup_is_narrow(self):
        key = self.save(allow_sharing=True)
        child = self.clip(key)
        token = self.archive.share("author", child, confirm=True, ttl_seconds=5)
        self.archive.__exit__(None, None, None)
        files = [self.root / ("e" * 32 + suffix) for suffix in (".part", ".ts", ".mp4")]
        keep = self.root / "my-recording.ts"
        for path in [*files, keep]:
            path.write_bytes(b"interrupted")
        self.archive = self.open()
        self.assertTrue(keep.exists())
        self.assertFalse(any(path.exists() for path in files))
        self.assertEqual(b"".join(self.archive.read(child, token=token)), TS)
        self.clock += 5
        with self.assertRaises(Denied):
            next(self.archive.read(child, token=token))
        self.assertEqual(len(self.archive.library("author")), 2)
        self.clock += 25
        self.assertEqual(self.archive.library("author"), [])
        self.assertTrue(keep.exists())
        self.assertFalse(list(self.root.glob("*.mp4")))

    def test_interruption_out_of_space_and_lost_rights_discard_temp_files(self):
        with self.assertRaises(Capacity):
            self.save(quota_bytes=100)
        with patch("stream_archive.shutil.disk_usage", return_value=SimpleNamespace(free=1)):
            with self.assertRaises(Capacity):
                self.save()
        with self.assertRaises(EOFError):
            with self.archive.record("author", "live", **OPTIONS) as (_, write):
                write(TS)
                raise EOFError()
        with self.assertRaises(InvalidMedia):
            with self.archive.record("author", "live", **OPTIONS) as (_, write):
                write(b"unsupported")
        with self.assertRaises(Denied):
            with self.archive.record("author", "live", **OPTIONS) as (_, write):
                write(TS)
                self.grant = None
        self.assertFalse(self.archive.recording("author", "live"))
        self.assertFalse(list(self.root.glob("*.part")))
        self.assertEqual(self.archive.library("author"), [])

    def test_unrelated_folder_is_never_cleaned(self):
        with tempfile.TemporaryDirectory() as folder:
            unrelated = Path(folder) / ("a" * 32 + ".ts")
            unrelated.write_bytes(TS)
            with self.assertRaises(PermissionError):
                Archive(folder, lambda *_: self.grant, account_bytes=4 * len(TS))
            self.assertEqual(unrelated.read_bytes(), TS)

    def test_private_single_writer(self):
        with self.assertRaises(BlockingIOError):
            self.open()
        self.root.chmod(0o755)
        with self.assertRaises(PermissionError):
            self.open()
        self.root.chmod(0o700)

    def test_no_buffer_before_consent_and_no_silent_reconnect(self):
        def playlist(number, stream="sample", stamp=103):
            return (f"#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:{number}\n"
                    f"#EXT-X-PROGRAM-DATE-TIME:1970-01-01T00:01:{stamp - 60}Z\n"
                    f"#EXTINF:1,\n{stream}_seg{number}.ts\n").encode()

        class Session:
            playlist = "/live/sample.m3u8"
            def __init__(self, parent, pages):
                self.parent, self.pages = parent, iter(pages)
                self.requested = []
            def open(self):
                pass
            def get(self, name):
                self.parent.clock += 1
                if name == self.playlist:
                    return next(self.pages)
                self.requested.append(name)
                return TS

        with patch("stream_capture.time.sleep"):
            events = []
            session = Session(self, [playlist(0, stamp=98), playlist(1, stamp=99),
                                     playlist(2, stamp=100), playlist(3, stamp=101)])
            capture(self.archive, "author", "live", session, notify=events.append, segment_count=1, **OPTIONS)
            self.assertEqual(events, [True, False])
            self.assertEqual(session.requested, ["/live/sample_seg3.ts"])
            for page in [playlist(2, "other"), playlist(3), playlist(2, stamp=97)]:
                events = []
                session = Session(self, [playlist(0, stamp=98), page])
                with self.assertRaises(InvalidMedia):
                    capture(self.archive, "author", "live", session, notify=events.append, segment_count=1, **OPTIONS)
                self.assertEqual(events, [True, False])
                self.assertFalse(session.requested)
        for page in [playlist(1, "../other"), playlist(1).replace(b"Z", b""),
                     playlist(1) + b"#EXT-X-DISCONTINUITY\n", playlist(1).replace(b"seg1", b"seg7")]:
            with self.assertRaises((InvalidMedia, CheckFailed)):
                segments(page)


if __name__ == "__main__":
    unittest.main()
