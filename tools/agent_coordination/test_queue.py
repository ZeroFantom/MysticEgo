"""Integration tests with real Git clients and an offline bare remote."""

from concurrent.futures import ThreadPoolExecutor
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Barrier, local
import unittest
from unittest.mock import patch

from agent_queue import GitQueue, QueueError, REF
from state import initial_state


CLI = Path(__file__).with_name("agent_queue.py").resolve()
CLOUD = "MYSTICEGO-CLOUD"
LOCAL = "MYSTICEGO-LOCAL"


class QueueGitTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.remote = self.directory / "upstream.git"
        self.checkout = self.directory / "checkout"
        self.command(self.directory, "init", "--bare", "--quiet", str(self.remote))
        self.command(self.directory, "init", "--quiet", "--initial-branch=main", str(self.checkout))
        self.command(self.checkout, "remote", "add", "origin", self.remote.as_uri())
        self.command(self.checkout, "-c", "user.name=Test", "-c", "user.email=t@example.invalid",
                     "commit", "--allow-empty", "--quiet", "-m", "Product code")
        self.command(self.checkout, "push", "--quiet", "origin", "main")
        (self.checkout / "existing").write_text("staged local edit", encoding="utf-8")
        self.command(self.checkout, "add", "existing")
        (self.checkout / "existing").write_text("unstaged local edit", encoding="utf-8")

    @staticmethod
    def command(directory, *args):
        return subprocess.check_output(["git", "-C", str(directory), *args]).decode().strip()

    def cli(self, *args, event=None, check=True):
        return subprocess.run(
            [sys.executable, "-B", str(CLI), *args], cwd=self.checkout,
            input=json.dumps(event) if event is not None else "", text=True,
            capture_output=True, check=check,
        )

    def queue(self):
        tmp = tempfile.TemporaryDirectory(dir=self.directory)
        self.addCleanup(tmp.cleanup)
        return GitQueue(tmp.name, self.remote.as_uri())

    def race(self, events):
        # Both writers read and validate exactly the same tip before either pushes.
        first_push = Barrier(2, timeout=15)
        writer = local()
        publish = GitQueue.publish

        def together(queue, parent, proposed):
            if not getattr(writer, "started", False):
                writer.started = True
                first_push.wait()
            return publish(queue, parent, proposed)

        with patch.object(GitQueue, "publish", together), ThreadPoolExecutor(max_workers=2) as pool:
            jobs = [pool.submit(self.queue().update, event) for event in events]
        return jobs

    def test_cli_writes_only_orphan_state_branch(self):
        refs = self.command(self.checkout, "show-ref")
        status = self.command(self.checkout, "status", "--porcelain=v1")
        product = self.command(self.remote, "rev-parse", "main")
        missing = self.cli("show", check=False)
        self.assertNotEqual(missing.returncode, 0)
        first = self.cli("init").stdout.strip()
        self.assertEqual(self.cli("init").stdout.strip(), first)
        self.assertEqual(json.loads(self.cli("show").stdout), initial_state())
        self.assertEqual(self.command(self.remote, "rev-list", "--parents", "-1", first), first)
        self.assertEqual(self.command(self.remote, "ls-tree", "--name-only", first), "state.json")
        event = {"op": "register", "actor": CLOUD, "capabilities": ["git"]}
        head = self.cli("apply", event=event).stdout.strip()
        self.assertEqual(self.command(self.remote, "rev-parse", f"{head}^"), first)
        bad = self.cli("apply", event={"op": "bad", "actor": CLOUD}, check=False)
        self.assertNotEqual(bad.returncode, 0)
        self.assertEqual(self.command(self.remote, "rev-parse", REF), head)
        self.assertEqual(self.command(self.checkout, "show-ref"), refs)
        self.assertEqual(self.command(self.checkout, "status", "--porcelain=v1"), status)
        self.assertEqual(self.command(self.remote, "rev-parse", "main"), product)

    def test_documented_cli_and_watcher_leave_trusted_tools_clean(self):
        # Execute a fresh copy just as a pinned local observer does. -B in CI's
        # interpreter must not hide side effects of the actual CLI subprocesses.
        scripts = self.checkout / "tools" / "agent_coordination"
        scripts.mkdir(parents=True)
        for name in ("agent_queue.py", "state.py", "watch.py"):
            shutil.copyfile(CLI.with_name(name), scripts / name)
        self.command(self.checkout, "add", "tools")
        before = self.command(self.checkout, "status", "--porcelain=v1", "--untracked-files=all")
        env = dict(os.environ)
        env.pop("PYTHONDONTWRITEBYTECODE", None)
        env.pop("PYTHONPYCACHEPREFIX", None)
        def execute(name, *args):
            return subprocess.run([sys.executable, str(scripts / name), *args],
                                  cwd=self.checkout, env=env, text=True,
                                  capture_output=True, check=True)
        head = execute("agent_queue.py", "init").stdout.strip()
        shown = json.loads(execute("agent_queue.py", "show").stdout)
        self.assertEqual(shown, initial_state())
        offers = json.loads(execute("watch.py", "--actor", LOCAL, "--polls", "1").stdout)
        self.assertEqual(offers, [])
        self.assertEqual(self.command(self.remote, "rev-parse", REF), head)
        self.assertEqual(before, self.command(self.checkout, "status", "--porcelain=v1", "--untracked-files=all"))
        self.assertEqual([], list(scripts.rglob("*.pyc")))

    def test_racing_initializers_and_independent_events_converge(self):
        heads = [job.result() for job in self.race([None, None])]
        self.assertEqual(heads[0], heads[1])
        events = [{"op": "register", "actor": actor, "capabilities": ["git"]} for actor in (CLOUD, LOCAL)]
        for job in self.race(events):
            job.result()
        _, state = self.queue().snapshot()
        self.assertEqual(set(state["agents"]), {CLOUD, LOCAL})
        self.assertEqual(self.command(self.remote, "rev-list", "--count", REF), "3")

    def test_competing_claim_is_revalidated_once_against_winner(self):
        q = self.queue()
        q.update()
        q.update({"op": "register", "actor": CLOUD, "capabilities": ["git"]})
        q.update({"op": "enqueue", "task": "build", "actor": CLOUD, "target": CLOUD,
                  "priority": "P0", "context": "build", "resources": ["android"],
                  "depends": [], "sha": "a" * 40, "budget": 120, "max_attempts": 2})
        event = {"op": "claim", "actor": CLOUD, "task": "build", "ttl": 30}
        jobs = self.race([event, event])
        errors = [job.exception() for job in jobs]
        self.assertEqual(errors.count(None), 1, str(errors))
        self.assertIsInstance(next(exc for exc in errors if exc is not None), ValueError)
        _, state = q.snapshot()
        self.assertEqual(state["tasks"]["build"]["status"], "ASSIGNED")
        self.assertEqual(self.command(self.remote, "rev-list", "--count", REF), "4")

    def test_protected_branch_refusal_never_replaces_state(self):
        q = self.queue()
        before = q.update()
        hook = self.remote / "hooks" / "update"
        hook.write_text("#!/bin/sh\nexit 1\n", encoding="utf-8")
        hook.chmod(0o700)
        with self.assertRaises(QueueError):
            q.update({"op": "register", "actor": CLOUD, "capabilities": ["git"]})
        self.assertEqual(q.head(), before)


if __name__ == "__main__":
    unittest.main()
