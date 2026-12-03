#!/usr/bin/env python3
"""PR-only bridge to the already successful canonical/offline rehearsal.

Never writes a shared cache, approves the baseline, signs or publishes a release.
Archive IDs and hashes are pinned to successful run 46854639099.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import tarfile
import zipfile

BASELINE_SHA = "3f6dfaddf63c2e8e22955205376653e25f2ab56b425bbd9de17e23034ccfebdd"
BASELINE_ZIP_SHA = "2a9d66c74ab46c9b7b1b6e542180d4624118daca9256ce4786a8853bb998f23d"
CACHE_ZIP_SHA = "0e72f6320f2abfb01f8ddb4988ffbc3f7f306c7bb455e26ff04f1d3b6fedbb27"
RUN_ID = 46854639099
ARTIFACTS = ((15590827932, BASELINE_ZIP_SHA), (15591531346, CACHE_ZIP_SHA))

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def require(condition, message):
    if not condition:
        raise ValueError(message)


def available_artifacts(report):
    """Return whether both pinned artifacts still exist. Wrong digests fail closed."""
    artifacts = report["artifacts"]
    require(isinstance(artifacts, list) and report["total_count"] == len(artifacts),
            "Incomplete GitHub artifact inventory")
    available = True
    for artifact_id, checksum in ARTIFACTS:
        entries = [item for item in artifacts if item["id"] == artifact_id]
        if not entries:
            available = False
            continue
        require(len(entries) == 1, "Duplicate pinned artifact metadata")
        entry = entries[0]
        require(isinstance(entry["expired"], bool), "Invalid pinned artifact expiry status")
        if entry["expired"]:
            available = False
        else:
            require(entry["digest"] == "sha256:" + checksum, "Unexpected pinned artifact digest")
    return available


def prepare_from_github(repository, runner_temp, run=subprocess.run, stage=None):
    """Use the temporary rehearsal when available, otherwise leave canonical inputs untouched."""
    require(os.environ.get("GITHUB_EVENT_NAME") == "pull_request",
            "Unreviewed rehearsal cache is restricted to PR builds")
    require(bool(re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)),
            "Invalid GitHub repository")
    require(runner_temp.is_absolute() and runner_temp.is_dir(), "Absolute runner directory required")
    endpoint = f"repos/{repository}/actions"
    response = run(["gh", "api", f"{endpoint}/runs/{RUN_ID}/artifacts?per_page=100"],
                   check=True, capture_output=True, timeout=30)
    if not available_artifacts(json.loads(response.stdout)):
        print("Pinned PR rehearsal expired or was removed. Running the usual canonical Gradle build.")
        return False
    with tempfile.TemporaryDirectory(prefix="android-pr-download-", dir=runner_temp) as download:
        archives = []
        for artifact_id, _ in ARTIFACTS:
            path = Path(download) / f"{artifact_id}.zip"
            with path.open("wb") as stream:
                run(["gh", "api", f"{endpoint}/artifacts/{artifact_id}/zip"],
                    check=True, stdout=stream, timeout=120)
            archives.append(path)
        (stage or prepare)(*archives, runner_temp / "pinned-pr-deps")
    return True


def prepare(baseline_zip, cache_zip, root):
    require(os.environ.get("GITHUB_EVENT_NAME") == "pull_request",
            "Unreviewed rehearsal cache is restricted to PR builds")
    require(root.is_absolute() and not root.exists(), "Fresh absolute staging directory required")
    metadata = Path("gradle/verification-metadata.xml")
    require(not metadata.exists() and not metadata.is_symlink(),
            "Never replace an existing committed baseline")
    require(digest(baseline_zip) == BASELINE_ZIP_SHA, "Unexpected checksum proposal ZIP")
    require(digest(cache_zip) == CACHE_ZIP_SHA, "Unexpected portable cache ZIP")
    root.mkdir(mode=0o700)
    with zipfile.ZipFile(baseline_zip) as archive:
        require(archive.namelist() == ["verification-metadata.xml"], "Unexpected baseline archive layout")
        data = archive.read("verification-metadata.xml")
        require(hashlib.sha256(data).hexdigest() == BASELINE_SHA, "Unexpected baseline contents")
    with zipfile.ZipFile(cache_zip) as archive:
        names = {"mysticego-rehearsal-cache.tar", "mysticego-rehearsal-cache.sha256"}
        require(len(archive.namelist()) == 2 and set(archive.namelist()) == names,
                "Unexpected portable ZIP layout")
        archive.extractall(root)
    tar_path = root / "mysticego-rehearsal-cache.tar"
    expected = (root / "mysticego-rehearsal-cache.sha256").read_text().strip()
    require(bool(re.fullmatch(r"[a-f0-9]{64}", expected)) and digest(tar_path) == expected,
            "Portable TAR digest mismatch")
    cache = root / "cache"
    cache.mkdir()
    with tarfile.open(tar_path, "r:") as archive:
        members = archive.getmembers()
        names = set()
        for member in members:
            parts = Path(member.name).parts
            require(parts and parts[0] == "modules-2" and ".." not in parts
                    and member.name not in names and (member.isfile() or member.isdir()),
                    "Unexpected TAR member")
            names.add(member.name)
        archive.extractall(cache, members=members, filter="data")
    metadata.parent.mkdir(exist_ok=True)
    metadata.write_bytes(data)
    from gradle_dependency_cache import validate
    count = validate(cache)
    for path in [*cache.rglob("*"), cache]:
        path.chmod(path.stat().st_mode & ~0o222)
    print(f"Pinned PR-only rehearsal: {count} verified artifacts; baseline not approved.")
    with open(os.environ["GITHUB_ENV"], "a") as env:
        env.write(f"GRADLE_RO_DEP_CACHE={cache}\n")

if __name__ == "__main__":
    if sys.argv[1:2] == ["--from-github"] and len(sys.argv) == 4:
        prepare_from_github(sys.argv[2], Path(sys.argv[3]))
        raise SystemExit(0)
    if len(sys.argv) != 4:
        raise SystemExit("Expected baseline ZIP, portable ZIP and fresh staging directory")
    prepare(*(Path(p) for p in sys.argv[1:]))
