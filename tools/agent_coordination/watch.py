"""Notify an operator about claimable work from a trusted checkout."""
import argparse
import json
from pathlib import Path
import sys
import tempfile
import time

# Keep the pinned observer checkout clean when called directly by a timer.
if __name__ == "__main__":
    sys.dont_write_bytecode = True

from agent_queue import GitQueue, QueueError, configured_url
from state import AGENTS, HEARTBEAT_TTL, LOCAL, WAITING, apply


def available(state, actor, now):
    # Project lease expiry in memory. Watching does not announce a live worker.
    view = apply(state, {"op": "register", "actor": actor,
                         "capabilities": state["agents"].get(actor, {}).get("capabilities", [])}, now)
    offers = []
    for key, task in view["tasks"].items():
        if task["status"] not in WAITING:
            continue
        remaining = task["budget"] - task["reserved_seconds"]
        try:
            apply(view, {"op": "claim", "actor": actor, "task": key, "ttl": min(300, remaining)}, now)
        except ValueError:
            continue
        offers.append((task["priority"], key, task["sha"], task["profile"], task["status"]))
    return [dict(zip(("priority", "task", "sha", "profile", "status"), row))
            for row in sorted(offers)]


def main():
    parser = argparse.ArgumentParser(description="Наблюдать очередь без выполнения заданий")
    parser.add_argument("--actor", choices=AGENTS, default=LOCAL)
    parser.add_argument("--polls", type=int, default=1)
    parser.add_argument("--interval", type=int, default=60)
    args = parser.parse_args()
    if not 1 <= args.polls <= 60 or not 15 <= args.interval <= HEARTBEAT_TTL:
        parser.error("polls: 1..60, interval: 15..900 секунд")
    previous = None
    try:
        with tempfile.TemporaryDirectory() as directory:
            queue = GitQueue(directory, configured_url(Path.cwd(), "origin"))
            for index in range(args.polls):
                _, state = queue.snapshot()
                if state is None:
                    raise QueueError("Очередь отсутствует")
                offers = available(state, args.actor, int(time.time()))
                if offers != previous:
                    print(json.dumps(offers, ensure_ascii=False), flush=True)
                    previous = offers
                if index + 1 < args.polls:
                    time.sleep(args.interval)
    except (QueueError, ValueError, OSError) as exc:
        parser.exit(1, str(exc) + "\n")


if __name__ == "__main__":
    main()
