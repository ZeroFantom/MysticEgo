"""Git transport for the MysticEgo development queue. Requires Python 3 and Git."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import uuid

# Direct invocation from a pinned, clean worktree is supported. Do not write
# interpreter artifacts beside trusted queue tools, even without python -B.
if __name__ == "__main__":
    sys.dont_write_bytecode = True

from state import apply, initial_state


REF = "refs/heads/coordination/state-v1"
STATE_PATH = "state.json"
MAX_PUSH_ATTEMPTS = 4


class QueueError(Exception):
    """Report a transport error without leaking credentials or remote output."""


def git(directory, *args, data=None, check=True):
    env = dict(os.environ)
    for name in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
                 "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
                 "GIT_NAMESPACE"):
        env.pop(name, None)
    env.update({
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_AUTHOR_NAME": "MysticEgo Coordination",
        "GIT_COMMITTER_NAME": "MysticEgo Coordination",
        "GIT_AUTHOR_EMAIL": "mysticego-coordination@users.noreply.github.com",
        "GIT_COMMITTER_EMAIL": "mysticego-coordination@users.noreply.github.com",
        "LC_ALL": "C",
    })
    try:
        proc = subprocess.run(
            ["git", "-C", str(directory), *args],
            input=data, capture_output=True, env=env, timeout=60, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise QueueError("Git недоступен или истекло время ожидания. Проверьте состояние очереди.") from exc
    if check and proc.returncode:
        raise QueueError(f"Ошибка git {args[0]}. Проверьте репозиторий и доступ к нему.")
    return proc


def configured_url(checkout, name):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_./-]*", name):
        raise QueueError("Укажите имя настроенного Git remote.")
    fetch = git(checkout, "remote", "get-url", "--all", name).stdout.splitlines()
    push = git(checkout, "remote", "get-url", "--push", "--all", name).stdout.splitlines()
    if not fetch or len(fetch) != 1 or fetch != push:
        raise QueueError("Для чтения и записи очереди требуется один общий адрес Git remote.")
    url = os.fsdecode(fetch[0])
    # Relative local paths are resolved by Git in the root of the source worktree.
    if not re.match(r"^(?:[\w+.-]+://|[^/]+:)", url):
        root = git(checkout, "rev-parse", "--show-toplevel").stdout.rstrip(b"\n")
        return str((Path(os.fsdecode(root)) / url).resolve())
    return url


class GitQueue:
    def __init__(self, directory, url):
        self.directory = directory
        git(directory, "init", "--bare", "--quiet", "--template=")
        git(directory, "config", "core.hooksPath", str(Path(directory).resolve() / "empty-hooks"))
        git(directory, "remote", "add", "queue-store", url)

    def head(self):
        proc = git(self.directory, "ls-remote", "--refs", "--exit-code", "queue-store", REF, check=False)
        if proc.returncode == 2:
            return None
        if proc.returncode:
            raise QueueError("Не удалось прочитать ветку очереди. Проверьте сеть и доступ.")
        lines = proc.stdout.decode("ascii").splitlines()
        if len(lines) != 1:
            raise QueueError("Неоднозначный ответ Git на запрос ветки очереди.")
        oid, ref = lines[0].split("\t")
        if ref != REF or not re.fullmatch("[0-9a-f]{40,64}", oid):
            raise QueueError("Некорректный ответ Git на запрос ветки очереди.")
        return oid

    def snapshot(self):
        if self.head() is None:
            return None, None
        # Read the object we actually fetched even if the ref advanced since ls-remote.
        git(self.directory, "fetch", "--quiet", "--no-tags", "--no-recurse-submodules",
            "--depth=1", "queue-store", REF)
        oid = git(self.directory, "rev-parse", "--verify", "FETCH_HEAD^{commit}").stdout.decode().strip()
        raw = git(self.directory, "cat-file", "blob", f"{oid}:{STATE_PATH}").stdout
        try:
            state = json.loads(raw)
        except (UnicodeError, ValueError) as exc:
            raise QueueError("Некорректный JSON в ветке очереди.") from exc
        if not isinstance(state, dict) or state.get("schema") != 1:
            raise QueueError("Неподдерживаемая схема состояния очереди.")
        return oid, state

    def commit(self, parent, state):
        body = (json.dumps(state, sort_keys=True, ensure_ascii=False, indent=2) + "\n").encode()
        blob = git(self.directory, "hash-object", "-w", "--stdin", data=body).stdout.decode().strip()
        tree_entry = f"100644 blob {blob}\t{STATE_PATH}\n".encode()
        tree = git(self.directory, "mktree", data=tree_entry).stdout.decode().strip()
        parents = ["-p", parent] if parent else []
        # Identical requests by simultaneous processes still compete for one lease.
        message = f"Coordination transaction {uuid.uuid4()}\n".encode()
        return git(self.directory, "commit-tree", tree, *parents, data=message).stdout.decode().strip()

    def publish(self, parent, proposed):
        proc = git(self.directory, "push", "--porcelain", "--no-follow-tags",
                   "queue-store", f"{proposed}:{REF}", check=False)
        if not proc.returncode:
            return True

        # Retry only an explicit ref rejection. A lost acknowledgement could follow
        # a successful push; replaying it automatically could apply an event twice.
        status = proc.stdout.splitlines()
        conflict = any(
            row.startswith(b"!\t") and any(reason in row for reason in (
                b"(non-fast-forward)", b"(fetch first)", b"(failed to update ref)",
                b"(incorrect old value provided)", b"(reference already exists)",
            ))
            for row in status
        )
        if conflict and self.head() != parent:
            return False
        raise QueueError("Git не подтвердил запись. Проверьте show, права ветки и сеть перед повтором.")

    def update(self, event=None):
        for _ in range(MAX_PUSH_ATTEMPTS):
            parent, state = self.snapshot()
            if event is None and parent:
                return parent
            if event is not None and not parent:
                raise QueueError("Очередь отсутствует. Координатор должен вызвать init.")
            updated = initial_state() if event is None else apply(state, event, int(time.time()))
            proposed = self.commit(parent, updated)
            if self.publish(parent, proposed):
                return proposed
        raise QueueError("Исчерпан лимит конфликтов обновления. Перечитайте состояние очереди.")


def main(argv=None):
    parser = argparse.ArgumentParser(description="Очередь агентов в Git, ветка coordination/state-v1.")
    parser.add_argument("--remote", default="origin", help="имя Git remote текущего checkout (origin)")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("init", help="создать очередь, существующее состояние сохраняется")
    sub.add_parser("show", help="вывести JSON последнего состояния")
    submit = sub.add_parser("apply", help="проверить и опубликовать одно событие JSON")
    submit.add_argument("file", nargs="?", default="-", help="файл события или - для stdin")
    args = parser.parse_args(argv)
    try:
        event = None
        if args.command == "apply":
            raw = sys.stdin.buffer.read() if args.file == "-" else Path(args.file).read_bytes()
            event = json.loads(raw)
            if not isinstance(event, dict):
                raise QueueError("Событие должно быть объектом JSON.")
        url = configured_url(Path.cwd(), args.remote)
        with tempfile.TemporaryDirectory(prefix="mysticego-queue-") as directory:
            queue = GitQueue(directory, url)
            if args.command == "show":
                oid, state = queue.snapshot()
                if not oid:
                    raise QueueError("Ветка очереди отсутствует.")
                print(json.dumps(state, ensure_ascii=False, indent=2))
            else:
                print(queue.update(event))
        return 0
    except (OSError, UnicodeError, ValueError, QueueError) as exc:
        print(f"Ошибка очереди: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
