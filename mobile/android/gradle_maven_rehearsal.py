#!/usr/bin/env python3
"""Experimental offline Maven tree from exact checksum proposal; no approval."""
import hashlib
import re
import sys
import time
from pathlib import Path
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.error import HTTPError, URLError
from gradle_dependency_cache import expected_checksums

SOURCES = (
    "https://dl.google.com/dl/android/maven2/",
    "https://repo.maven.apache.org/maven2/",
    "https://maven-central.storage-download.googleapis.com/maven2/",
    "https://maven-central-eu.storage-download.googleapis.com/maven2/",
    "https://maven-central-asia.storage-download.googleapis.com/maven2/",
)
MAX_BYTES = 256 * 1024 * 1024

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def relative(key):
    group, module, version, name = key
    if not all(re.fullmatch(r"[A-Za-z0-9_+.-]+", part) and part not in (".", "..")
               for part in key) or any(not x for x in group.split(".")):
        raise ValueError("Unsafe Maven coordinate")
    return "/".join([*group.split("."), module, version, name])

def populate(root, checksums):
    if root.exists() or root.is_symlink():
        raise ValueError("Destination must not exist")
    root.mkdir(mode=0o700, parents=True)
    opener = build_opener(NoRedirect())
    # Sequential per runner, bounded traffic; honor rate limits instead of
    # switching hosts to evade a server's explicit 429.
    limited = set()
    for key, digest in sorted(checksums.items()):
        rel = relative(key)
        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        for source in SOURCES:
            if source in limited:
                continue
            try:
                with opener.open(Request(source + rel, headers={"User-Agent": "MysticEgo-CI-checksum-rehearsal/1"}), timeout=30) as response:
                    data = response.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES or hashlib.sha256(data).hexdigest() != digest:
                    raise ValueError("Checksum or size mismatch: " + rel)
                dest.write_bytes(data)
                break
            except HTTPError as exc:
                if exc.code == 429:
                    raise ValueError("Rate limit; stop prefetch without alternate retry") from exc
                if exc.code not in (404, 410):
                    print(f"Source response {exc.code}: {rel}", flush=True)
                # Absence may indicate a different publishing repository.
                if exc.code not in (404, 410):
                    raise
            except (URLError, TimeoutError) as exc:
                raise ValueError("Transport failure: " + rel) from exc
        else:
            raise ValueError("No matching published artifact: " + rel)
        time.sleep(0.1)
    print(f"Verified Maven tree: {len(checksums)} files", flush=True)

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: gradle_maven_rehearsal.py DEST")
    populate(Path(sys.argv[1]), expected_checksums(Path("gradle/verification-metadata.xml")))
