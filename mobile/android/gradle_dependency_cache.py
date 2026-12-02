#!/usr/bin/env python3
"""Stage and inspect an exact-baseline Gradle 8.13 dependency cache."""
import hashlib
from pathlib import Path
import shutil
import stat
import sys
import xml.etree.ElementTree as ET
from gradle_retry import verified_metadata

BASELINE = Path("gradle/verification-metadata.xml")
NS = "{https://schema.gradle.org/dependency-verification}"
FILE_STORE = "files-2.1"
METADATA_STORE = "metadata-2.107"


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def expected_checksums(baseline):
    if not verified_metadata(baseline):
        raise ValueError("Reviewed checksum baseline required")
    root = ET.parse(baseline).getroot()
    result = {}
    for component in root.find(NS + "components"):
        for artifact in component:
            key = tuple(component.attrib[n] for n in ("group", "name", "version")) + (artifact.attrib["name"],)
            if key in result:
                raise ValueError("Duplicate artifact coordinates")
            result[key] = artifact[0].attrib["value"].lower()
    return result


def entries(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Expected ordinary cache directory")
    for path in sorted(root.iterdir()):
        mode = path.lstat().st_mode
        if stat.S_ISDIR(mode):
            yield from entries(path)
        elif stat.S_ISREG(mode):
            if path.name != "gc.properties" and not path.name.endswith(".lock"):
                yield path
        else:
            raise ValueError("Special file in cache")


def checked_artifacts(root, checksums, *, omit_unused_metadata=False):
    count = 0
    for path in entries(root):
        parts = path.relative_to(root).parts
        if len(parts) != 5:
            raise ValueError("Unexpected Gradle artifact cache layout")
        key = parts[:3] + (parts[4],)
        digest = checksums.get(key)
        if digest is None:
            # Gradle may fetch a POM as auxiliary metadata while actually using
            # the verified .module file for this component. Never publish that
            # unlisted POM. Only staging may omit these unused metadata files;
            # validation of the staged/restored cache always refuses them.
            if (omit_unused_metadata and path.suffix in (".pom", ".module")
                    and any(item[:3] == key[:3] for item in checksums)):
                print("Omitting unlisted auxiliary metadata: " + "/".join(key))
                continue
            raise ValueError("Unreviewed dependency: " + "/".join(key))
        if sha256(path) != digest:
            raise ValueError("Modified dependency: " + "/".join(key))
        count += 1
        yield path
    if not count:
        raise ValueError("Empty dependency cache")


def validate(root, baseline=BASELINE):
    checksums = expected_checksums(baseline)
    modules = root / "modules-2"
    if root.is_symlink() or modules.is_symlink() or set(p.name for p in root.iterdir()) != {"modules-2"}:
        raise ValueError("Unexpected dependency cache root")
    if set(p.name for p in modules.iterdir()) != {FILE_STORE, METADATA_STORE}:
        raise ValueError("Unexpected dependency cache stores")
    count = sum(1 for _ in checked_artifacts(modules / FILE_STORE, checksums))
    # Gradle binary resolution metadata comes only from the trusted seeder.
    # No build outputs, transforms, init scripts, daemon or credentials are copied.
    metadata = list(entries(modules / METADATA_STORE))
    if not metadata:
        raise ValueError("Missing resolution metadata")
    return count


def stage(source, root, baseline=BASELINE):
    checksums = expected_checksums(baseline)
    if source.is_symlink() or root.exists() or root.is_symlink():
        raise ValueError("Invalid source or destination")
    target = root / "modules-2"
    for store, files in ((FILE_STORE, checked_artifacts(source / FILE_STORE, checksums, omit_unused_metadata=True)),
                         (METADATA_STORE, entries(source / METADATA_STORE))):
        for path in files:
            dest = target / store / path.relative_to(source / store)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)
    return validate(root, baseline)


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "stage":
        count = stage(Path(sys.argv[2]), Path(sys.argv[3]))
    elif len(sys.argv) == 3 and sys.argv[1] == "validate":
        count = validate(Path(sys.argv[2]))
    else:
        raise SystemExit("Usage: gradle_dependency_cache.py stage SOURCE DEST | validate DEST")
    print(f"Verified dependency cache: {count} artifact files.")
