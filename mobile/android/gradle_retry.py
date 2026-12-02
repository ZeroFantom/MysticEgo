#!/usr/bin/env python3
"""Retry only the known Maven Central classpath HTTP 429 configuration failure."""
import random
import re
import subprocess
import sys
import time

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


def build(tasks, run=run_once, sleep=time.sleep, jitter=lambda: random.uniform(0, 5)):
    for attempt in range(1, MAX_ATTEMPTS + 1):
        status, log = run(tasks)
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
    raise SystemExit(build(sys.argv[1:]))
