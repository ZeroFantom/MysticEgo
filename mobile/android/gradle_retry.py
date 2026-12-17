#!/usr/bin/env python3
"""Retry only the known Maven Central classpath HTTP 429 configuration failure."""
import os
import random
import re
import subprocess
import sys
import time
from pathlib import Path
import xml.etree.ElementTree as ET

MAX_ATTEMPTS = 3
MAX_CAPTURE = 2_000_000
RATE_LIMIT = re.compile(
    r"Could not GET 'https://repo\.maven\.apache\.org/maven2/[^'\s]+"
    r"'\. Received status code 429 from server: Too Many Requests"
)


def retryable(log):
    # Refuse unknown Gradle output, task failures, and multiple failures.
    if log.count("* What went wrong:") != 1 or log.count("FAILURE:") != 1:
        return False
    if re.search(r"(?m)^> Task |Execution failed for task|BUILD SUCCESSFUL", log):
        return False
    _, failure = log.split("* What went wrong:", 1)
    if "* Try:" not in failure:
        return False
    body, _ = failure.split("* Try:", 1)
    lines = [line.rstrip() for line in body.splitlines() if line.strip()]
    if len(lines) < 3 or lines[:2] != [
        "A problem occurred configuring root project 'MysticEgoMobile'.",
        "> Could not resolve all artifacts for configuration 'classpath'.",
    ]:
        return False
    branches = []
    for line in lines[1:]:
        stripped = line.lstrip()
        if stripped.startswith("> "):
            message = stripped[2:]
            if re.fullmatch(r"There are \d+ more failures with identical causes\.", message):
                continue
            if not (message.startswith(("Could not resolve ", "Could not get resource ",
                                       "Could not parse POM "))
                    or RATE_LIMIT.fullmatch(message)):
                return False
            branches.append((len(line) - len(stripped), message))
        elif stripped != "Required by:" and not stripped.startswith("root project :"):
            return False
    # Every terminal cause must be the same verified host/status.
    leaves = [message for i, (indent, message) in enumerate(branches)
              if i == len(branches) - 1 or branches[i + 1][0] <= indent]
    return bool(leaves) and all(RATE_LIMIT.fullmatch(message) for message in leaves)


def verified_metadata(path=Path("gradle/verification-metadata.xml")):
    """Missing baseline means canonical-only. Invalid baseline stops the build."""
    if not path.exists():
        return False
    if not path.is_file() or path.is_symlink() or path.stat().st_size > 16_000_000:
        raise ValueError("Unsafe verification metadata path")
    data = path.read_bytes()
    if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
        raise ValueError("Unsupported verification metadata declaration")
    root = ET.fromstring(data)
    ns = "{https://schema.gradle.org/dependency-verification}"
    if root.tag != ns + "verification-metadata":
        raise ValueError("Invalid Gradle verification metadata")
    config = root.find(ns + "configuration")
    components = root.find(ns + "components")
    if config is None or components is None or not len(components):
        raise ValueError("Missing verification configuration or components")
    if config.findtext(ns + "verify-metadata") != "true":
        raise ValueError("Metadata verification is required")
    if any(item.tag not in (ns + "verify-metadata", ns + "verify-signatures")
           for item in config):
        raise ValueError("Broad trust or unsupported verification configuration")
    if any(item.tag not in (ns + "configuration", ns + "components") for item in root):
        raise ValueError("Unexpected verification metadata section")
    for component in components:
        if component.tag != ns + "component" or not len(component):
            raise ValueError("Empty or invalid component")
        for artifact in component:
            if artifact.tag != ns + "artifact" or not artifact.get("name"):
                raise ValueError("Invalid artifact")
            if len(artifact) != 1 or artifact[0].tag != ns + "sha256":
                raise ValueError("Exactly one reviewed SHA-256 per artifact required")
            if not re.fullmatch(r"[a-fA-F0-9]{64}", artifact[0].get("value", "")) or len(artifact[0]):
                raise ValueError("Invalid or alternative artifact checksum")
    return True


def run_once(tasks):
    command = ["gradle", "--no-daemon", "--console=plain", *tasks]
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, encoding="utf-8", errors="replace") as process:
        captured = []
        size = 0
        for line in process.stdout:
            print(line, end="", flush=True)
            size += len(line)
            if size <= MAX_CAPTURE:
                captured.append(line)
        status = process.wait()
        return status, "".join(captured) if size <= MAX_CAPTURE else ""


def build(tasks, run=run_once, sleep=time.sleep, jitter=lambda: random.uniform(0, 5),
          verified=False, offline_cache=False):
    # No checksum generation, lenient mode, arbitrary source or task override.
    mini = [":mini:testDebugUnitTest", ":mini:lintDebug", ":mini:assembleDebug"]
    if tasks != mini and (not tasks or any(not re.fullmatch(r":app:[A-Za-z][A-Za-z0-9]*", task) for task in tasks)):
        raise ValueError("Only explicit Android app tasks are supported")
    if offline_cache and not verified:
        raise ValueError("Offline dependency cache requires reviewed verification metadata")
    strict_tasks = ["--dependency-verification", "strict", *tasks] if verified else tasks
    if offline_cache:
        # The cache is already checked against the exact committed baseline.
        # No network or retry after a strict offline failure; do not mask missing,
        # altered or unreviewed dependencies by fetching a replacement.
        status, _ = run(["--offline", "--rerun-tasks", "--no-build-cache", *strict_tasks])
        return 0 if status == 0 else status if status > 0 else 1
    for attempt in range(1, MAX_ATTEMPTS + 1):
        status, log = run(strict_tasks)
        if status == 0:
            return 0
        if attempt == MAX_ATTEMPTS or not retryable(log):
            return status if status > 0 else 1
        delay = 15 * (2 ** (attempt - 1)) + jitter()
        print(f"Maven Central classpath HTTP 429; retry {attempt + 1}/{MAX_ATTEMPTS} after {delay:.1f}s.",
              flush=True)
        sleep(delay)
    raise AssertionError("Unreachable retry state")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Gradle tasks required")
    verified = verified_metadata()
    cache = os.environ.get("GRADLE_RO_DEP_CACHE")
    if cache:
        if not verified or not Path(cache).is_absolute():
            raise ValueError("An absolute read-only cache and reviewed baseline are required")
        from gradle_dependency_cache import validate
        validate(Path(cache))
    result = build(sys.argv[1:], verified=verified, offline_cache=bool(cache))
    if cache:
        validate(Path(cache))
    raise SystemExit(result)
