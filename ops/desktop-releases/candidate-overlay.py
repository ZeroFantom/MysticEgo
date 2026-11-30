#!/usr/bin/env python3
"""Prepare a verified previous-bundle overlay; no network or publication."""
import argparse
import hashlib
import json
import os
import subprocess
from pathlib import Path, PurePosixPath

def require(ok, message):
    if not ok:
        raise ValueError(message)

def safe_path(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and all(p not in ("", ".", "..") for p in name.split("/")) and "\\" not in name, "Unsafe source path")
    return path

def tracked(revision):
    data = subprocess.check_output(["git", "ls-tree", "-r", "-z", "--name-only", revision])
    return {name.decode("utf-8") for name in data.split(b"\0") if name}

def prune(root, previous, current):
    require(root.is_dir() and not root.is_symlink(), "Invalid bundle root")
    for name in previous | current:
        safe_path(name)
    files = set()
    directories = set()
    for folder, dirs, names in os.walk(root, followlinks=False):
        for name in dirs + names:
            path = Path(folder) / name
            require(not path.is_symlink(), f"Bundle symlink requires review: {path.relative_to(root)}")
            rel = path.relative_to(root).as_posix()
            if path.is_dir():
                directories.add(rel)
            else:
                require(path.is_file(), "Unsupported bundle entry")
                files.add(rel)
    removed = sorted(files & (previous - current))
    remaining = files - set(removed)
    for name in current:
        require(not any(old.startswith(name + "/") for old in remaining), f"Untracked content blocks replacement: {name}")
        parts = safe_path(name).parts
        for i in range(1, len(parts)):
            require("/".join(parts[:i]) not in remaining, f"File blocks source directory: {name}")
    inherited = []
    for name in sorted(remaining - current):
        path = root / name
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        inherited.append({"path": name, "size": path.stat().st_size, "sha256": digest})
    for name in removed:
        (root / name).unlink()
    for name in sorted(directories, key=lambda n: (n.count("/"), n), reverse=True):
        path = root / name
        if name in current or any(name.startswith(p + "/") for p in current):
            if path.is_dir() and not any(path.iterdir()):
                path.rmdir()
    return {"removed": removed, "inherited": inherited, "stage": "before-source-overlay", "reviewRequired": True}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--previous", required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    report = prune(args.root, tracked(args.previous), tracked("HEAD"))
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"Removed {len(report['removed'])} obsolete tracked paths; {len(report['inherited'])} inherited files require review")

if __name__ == "__main__":
    main()
