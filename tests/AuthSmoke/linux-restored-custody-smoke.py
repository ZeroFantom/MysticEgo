"""Disposable CI-only custody of an actual restored Auth candidate after SIGKILL."""
import hashlib
import os
import pathlib
import pwd
import re
import sqlite3
import stat
import subprocess
import sys
import tempfile

PROBE = r"""
import pathlib, sqlite3, sys
root = pathlib.Path(sys.argv[1])
db = root / "auth.db"
keys = [root / "ring" / name for name in sys.argv[3:]]
if sys.argv[2] == "deny":
    for path in [db, *keys]:
        try:
            with path.open("rb") as stream:
                stream.read(1)
        except PermissionError:
            continue
        raise RuntimeError("retired or unrelated UID can read candidate")
else:
    for path in keys:
        if not path.read_bytes():
            raise RuntimeError("empty encrypted key")
    with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
        if conn.execute("SELECT id FROM mysticego_restore_quarantine").fetchall() != [(1,)]:
            raise RuntimeError("quarantine marker missing")
"""

def main():
    if (len(sys.argv) != 4 or sys.argv[1] != "--disposable-ci" or
            sys.platform != "linux" or os.geteuid() != 0 or
            os.environ.get("GITHUB_ACTIONS") != "true"):
        raise SystemExit("Explicit disposable Linux CI required")
    old = pwd.getpwuid(int(os.environ["SUDO_UID"]))
    successor = pwd.getpwnam("daemon")
    foreign = pwd.getpwnam("nobody")
    if min(old.pw_uid, successor.pw_uid, foreign.pw_uid) <= 0 or len({old.pw_uid, successor.pw_uid, foreign.pw_uid}) != 3:
        raise RuntimeError("Three distinct unprivileged UIDs required")
    root, candidate = map(pathlib.Path, sys.argv[2:])
    if (root.parent != pathlib.Path(tempfile.gettempdir()).resolve() or
            not root.name.startswith("auth-backup-fixture-") or root.resolve() != root or
            candidate.parent != root or candidate.resolve() != candidate or
            not re.fullmatch(r"auth-quarantine-[0-9a-f]{32}", candidate.name)):
        raise RuntimeError("Unexpected disposable candidate path")
    def checked(path, directory):
        st = path.lstat()
        if (st.st_uid != old.pw_uid or stat.S_IMODE(st.st_mode) != (0o700 if directory else 0o600) or
                not (stat.S_ISDIR(st.st_mode) if directory else stat.S_ISREG(st.st_mode) and st.st_nlink == 1)):
            raise RuntimeError("Unexpected custody object")
        return st
    checked(root, True)
    checked(candidate, True)
    if {p.name for p in candidate.iterdir()} != {"auth.db", "ring"}:
        raise RuntimeError("Unexpected candidate contents or SQLite sidecar")
    checked(candidate / "ring", True)
    keys = sorted(p.name for p in (candidate / "ring").iterdir())
    if not keys or any(not re.fullmatch(r"(?:key-[0-9a-fA-F-]{36}|revocation-[A-Za-z0-9_.-]{1,100})\.xml", k) for k in keys):
        raise RuntimeError("Unexpected key ring entries")
    if not any(k.startswith("key-") for k in keys):
        raise RuntimeError("Missing encrypted key")
    dirs = [pathlib.Path("."), pathlib.Path("ring")]
    files = [pathlib.Path("auth.db"), *[pathlib.Path("ring") / k for k in keys]]
    original = {p: checked(candidate / p, p in dirs) for p in [*dirs, *files]}
    hashes = {p: hashlib.sha256((candidate / p).read_bytes()).digest() for p in files}
    def probe(account, path, mode):
        subprocess.run([sys.executable, "-I", "-c", PROBE, str(path), mode, *keys],
                       user=account.pw_uid, group=account.pw_gid, extra_groups=[],
                       env={"PATH": "/usr/bin:/bin"}, cwd="/", timeout=15, check=True)
    with tempfile.TemporaryDirectory(prefix="mysticego-actual-custody-") as temp:
        outer = pathlib.Path(temp)
        outer.chmod(0o711)
        staged = outer / "candidate"
        # Rename actual candidate, not a synthetic copy. Only a disposable fixture is touched.
        candidate.rename(staged)
        try:
            for p in [*files, *reversed(dirs)]:
                os.chown(staged / p, successor.pw_uid, successor.pw_gid)
            probe(old, staged, "deny")
            probe(foreign, staged, "deny")
            probe(successor, staged, "inspect")
            if any(hashlib.sha256((staged / p).read_bytes()).digest() != hashes[p] for p in files):
                raise RuntimeError("Read-only custody changed actual candidate")
            if any((staged / p).stat().st_ino != original[p].st_ino for p in original):
                raise RuntimeError("Actual candidate inode changed")
        finally:
            for p, st in original.items():
                os.chown(staged / p, st.st_uid, st.st_gid)
                os.chmod(staged / p, stat.S_IMODE(st.st_mode))
            staged.rename(candidate)
    print("Actual restored storage custody passed: distinct UIDs, retired and unrelated read denial, successor read-only quarantine inspection, exact file hashes and inodes unchanged. No activation.")

if __name__ == "__main__":
    main()
