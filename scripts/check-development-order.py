#!/usr/bin/env python3
"""Check the roadmap offline or reconcile it read-only against open GitHub items."""

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
REPO = "ZeroFantom/MysticEgo"
LINK = re.compile(rf"\[#([1-9]\d*)\]\(https://github\.com/{REPO}/(issues|pull)/\1\)")
KINDS = ("issues", "pull")


def parse(document):
    """Require one home per item. Dependencies must point to an earlier row."""
    seen, groups = {}, set()
    for line in document.splitlines():
        if not line.startswith("|") or line.startswith(("| № ", "|---")):
            continue
        row = [value.strip() for value in line.strip("|").split("|")]
        if not line.endswith("|") or len(row) != 6 or not all(row):
            raise ValueError(f"Malformed row: {line[:40]}")
        key, stage, after, issues, pulls, _ = row
        if key != f"{len(groups)+1:02d}" or not re.fullmatch(r"(P[0-3]|R&D|Выпуск) · .+", stage):
            raise ValueError(f"Check sequence and priority in row {key}")
        dependencies = [] if after == "—" else after.split()
        if len(set(dependencies)) != len(dependencies) or not set(dependencies) <= groups:
            raise ValueError(f"Unknown, later or repeated prerequisite in row {key}: {after}")
        if issues == pulls == "—":
            raise ValueError(f"Empty row {key}")
        for kind, field in zip(KINDS, (issues, pulls)):
            if field == "—":
                continue
            for link in field.split():
                match = LINK.fullmatch(link)
                if not match or match[2] != kind:
                    raise ValueError(f"Bad {kind} link in row {key}: {link}")
                number = int(match[1])
                if number in seen:
                    raise ValueError(f"Repeated item #{number} in row {key}")
                seen[number] = kind
        groups.add(key)
    if not groups:
        raise ValueError("No roadmap rows")
    return seen


def github():
    # The Issues API includes PRs. Request both in one paginated walk.
    lines = subprocess.check_output(
        ["gh", "api", "--paginate", f"repos/{REPO}/issues?state=open&per_page=100&sort=created&direction=asc",
         "--jq", '.[] | [.number, has("pull_request"), (.body // "" | contains("**Целевая ветка:**"))]'],
        text=True, encoding="utf-8")
    live = {}
    for line in lines.splitlines():
        number, pr, assigned = json.loads(line)
        if number in live:
            raise ValueError(f"Duplicate #{number} in GitHub results, retry")
        if not pr and not assigned:
            raise ValueError(f"Missing target branch in issue #{number}")
        live[number] = "pull" if pr else "issues"
    return live


def reconcile(plan, live):
    differences = [f"#{n}: plan={plan.get(n)}, GitHub={live.get(n)}"
                   for n in sorted(plan.keys() | live.keys()) if plan.get(n) != live.get(n)]
    if differences:
        raise ValueError("\n".join(differences))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--github", action="store_true", help="compare open items using the local gh CLI")
    args = parser.parse_args()
    try:
        plan = parse((ROOT / "docs/development-order.md").read_text(encoding="utf-8"))
        if args.github:
            reconcile(plan, github())
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
    print("GitHub" if args.github else "Offline", *(f"{k}={list(plan.values()).count(k)}" for k in KINDS))


if __name__ == "__main__":
    main()
