"""Disposable Linux CI rehearsal, never an installer or production fencing tool."""
import grp
import os
import pathlib
import pwd
import selectors
import sqlite3
import subprocess
import sys
import tempfile

CHILD = r"""
import pathlib, sqlite3, sys
root = pathlib.Path(sys.argv[1])
mode = sys.argv[2]
db = root / "auth.db"
key = root / "ring" / "key-fixture.xml"
if mode == "deny":
    try:
        key.read_bytes()
    except PermissionError:
        pass
    else:
        raise RuntimeError("key path was readable")
    try:
        with sqlite3.connect(db.as_uri() + "?mode=rw", uri=True) as conn:
            conn.execute("SELECT payload FROM fixture").fetchone()
    except (PermissionError, sqlite3.OperationalError):
        pass
    else:
        raise RuntimeError("database path was accessible")
elif mode == "hold":
    with key.open("rb") as held_key, sqlite3.connect(db) as conn:
        conn.execute("UPDATE fixture SET payload=20 WHERE id=1")
        conn.commit()
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("UPDATE fixture SET payload=99 WHERE id=1")
        print("held", flush=True)
        if sys.stdin.readline().strip() != "probe":
            raise RuntimeError("unexpected control message")
        held_key.seek(0)
        if held_key.read() != b"fixture-wrapped-key":
            raise RuntimeError("unexpected key contents")
        print("descriptor-still-readable", flush=True)
        sys.stdin.readline()
        raise RuntimeError("old process was not terminated")
elif mode == "replacement":
    if key.read_bytes() != b"fixture-wrapped-key":
        raise RuntimeError("key material changed")
    with sqlite3.connect(db) as conn:
        if conn.execute("SELECT payload FROM fixture WHERE id=1").fetchone() != (20,):
            raise RuntimeError("old uncommitted write was not rolled back")
        conn.execute("UPDATE fixture SET payload=30 WHERE id=1")
else:
    raise RuntimeError("unknown fixture mode")
"""

def main():
    if (sys.argv[1:] != ["--disposable-ci"] or sys.platform != "linux"
            or os.geteuid() != 0 or os.environ.get("GITHUB_ACTIONS") != "true"):
        raise SystemExit("Requires explicit disposable Linux GitHub Actions fixture")
    old, new = pwd.getpwnam("nobody"), pwd.getpwnam("daemon")
    if min(old.pw_uid, new.pw_uid, old.pw_gid, new.pw_gid) <= 0 or old.pw_uid == new.pw_uid or old.pw_gid == new.pw_gid:
        raise RuntimeError("Separate unprivileged fixture identities required")
    with tempfile.TemporaryDirectory(prefix="mysticego-storage-fence-") as temp:
        outer = pathlib.Path(temp)
        outer.chmod(0o711)
        root = outer / "store"
        root.mkdir(mode=0o700)
        ring = root / "ring"
        ring.mkdir(mode=0o700)
        db = root / "auth.db"
        key = ring / "key-fixture.xml"
        key.write_bytes(b"fixture-wrapped-key")
        with sqlite3.connect(db) as conn:
            conn.execute("PRAGMA journal_mode=DELETE")
            conn.execute("CREATE TABLE fixture(id INTEGER PRIMARY KEY,payload INTEGER NOT NULL)")
            conn.execute("INSERT INTO fixture VALUES(1,10)")
        def grant(account):
            # Only known, fixture-owned objects. Fail on unexpected paths.
            allowed = {root, ring, db, key, root / "auth.db-journal"}
            for entry in [root, *root.rglob("*")]:
                if entry not in allowed or entry.is_symlink() or not (entry.is_dir() or entry.is_file()):
                    raise RuntimeError("Unexpected fixture filesystem object")
                os.chown(entry, 0, account.pw_gid)
                entry.chmod(0o770 if entry.is_dir() else 0o660)
        def start(account, mode):
            return subprocess.Popen(
                [sys.executable, "-I", "-c", CHILD, str(root), mode],
                user=account.pw_uid, group=account.pw_gid, extra_groups=[],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                text=True, cwd="/", env={"PATH": "/usr/bin:/bin"})
        def finish(account, mode):
            with start(account, mode) as proc:
                try:
                    out, err = proc.communicate(timeout=15)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.communicate()
                    raise
                if proc.returncode:
                    raise RuntimeError(f"{mode} failed: {err}")
        def line(proc, expected):
            with selectors.DefaultSelector() as selector:
                selector.register(proc.stdout, selectors.EVENT_READ)
                if not selector.select(timeout=15):
                    raise RuntimeError("Fixture child did not respond")
            if proc.stdout.readline().strip() != expected:
                raise RuntimeError("Unexpected child response")
        grant(old)
        finish(new, "deny")
        with start(old, "hold") as proc:
            try:
                line(proc, "held")
                # Close fresh traversal first. Existing descriptor remains usable.
                root.chmod(0o700)
                finish(old, "deny")
                finish(new, "deny")
                proc.stdin.write("probe\n")
                proc.stdin.flush()
                line(proc, "descriptor-still-readable")
            finally:
                if proc.poll() is None:
                    proc.kill()
                proc.communicate(timeout=15)
            if proc.returncode != -9:
                raise RuntimeError("Exact old fixture process termination not confirmed")
        # No credentials or real data are present. Transfer only disposable files.
        grant(new)
        finish(old, "deny")
        finish(new, "replacement")
        finish(old, "deny")
        with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
            if conn.execute("SELECT payload FROM fixture WHERE id=1").fetchone() != (30,):
                raise RuntimeError("Replacement write not confirmed")
        print("Linux storage fence smoke passed: distinct unprivileged UIDs, SQLite transaction rollback, key path refusal, existing descriptor survives chmod, exact old process termination, replacement admission. Synthetic key fixture; no activation.")

if __name__ == "__main__":
    main()
