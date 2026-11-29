#!/usr/bin/env python3
"""Read-only checks for an exact release candidate; never publishes or signs."""
import argparse
import hashlib
import json
import re
from pathlib import Path

TAG = "v1.0.0-beta.7-r3.2.49"
ROLES = ("orchestra", "global", "local", "agent", "audit")
APK = "MysticEgo-Mobile-Android.apk"

def require(condition, message):
    if not condition:
        raise ValueError(message)

def source(root, tag):
    require(tag == TAG, "Unexpected candidate tag")
    for role in ROLES:
        info = json.loads((root / "frontend/apps" / role / "public/release-info.json").read_text(encoding="utf-8"))
        require(info.get("installed") == tag, f"Version mismatch: {role}")
    require((root / "docs/releases/beta7-r3.2.49.md").is_file(), "Missing candidate notes")

def android(root, tag, sha, code):
    require(tag == TAG and re.fullmatch(r"[0-9a-f]{40}", sha), "Unexpected candidate identity")
    require(re.fullmatch(r"[1-9][0-9]{0,9}", code) and 2 <= int(code) <= 2100000000, "Invalid version code")
    expected = {APK, "SHA256SUMS-android.txt", "COMMIT.txt", "VERSION.txt", "ANDROID-VERSION-CODE.txt"}
    require({p.name for p in root.iterdir()} == expected, "Unexpected Android artifact inventory")
    require(all((root / name).is_file() and not (root / name).is_symlink() for name in expected), "Invalid Android artifact file")
    for name, value in (("COMMIT.txt", sha), ("VERSION.txt", tag), ("ANDROID-VERSION-CODE.txt", code)):
        require((root / name).read_text(encoding="utf-8").strip() == value, f"Candidate metadata mismatch: {name}")
    manifest = (root / "SHA256SUMS-android.txt").read_text(encoding="utf-8")
    match = re.fullmatch(r"([0-9a-f]{64})  MysticEgo-Mobile-Android\.apk\n?", manifest)
    require(match is not None, "Invalid Android checksum manifest")
    with (root / APK).open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").hexdigest() == match[1] and stream.tell() > 0, "APK checksum or size mismatch")
    # Signing and certificate validation belong to the protected signing job.
    # A manifest alone never proves that an arbitrary imported APK is signed.

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("source", "android"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--sha", default="")
    parser.add_argument("--code", default="")
    args = parser.parse_args()
    try:
        if args.mode == "source":
            source(args.root, args.tag)
        else:
            android(args.root, args.tag, args.sha, args.code)
    except (ValueError, OSError, TypeError) as exc:
        parser.exit(1, f"Candidate rejected: {exc}\n")
    print("Candidate metadata checks passed; no publication performed.")

if __name__ == "__main__":
    main()
