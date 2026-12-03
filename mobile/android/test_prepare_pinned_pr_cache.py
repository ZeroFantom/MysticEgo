import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from prepare_pinned_pr_cache import ARTIFACTS, RUN_ID, available_artifacts, prepare_from_github


def inventory():
    return {
        "total_count": len(ARTIFACTS),
        "artifacts": [
            {"id": artifact, "digest": "sha256:" + checksum, "expired": False}
            for artifact, checksum in ARTIFACTS
        ],
    }


class PinnedCacheTests(unittest.TestCase):
    def simulate(self, root, report, *, fail_download=False):
        calls = []

        def run(command, **options):
            calls.append(command[-1])
            if f"/runs/{RUN_ID}/artifacts?" in command[-1]:
                return subprocess.CompletedProcess(command, 0, stdout=json.dumps(report))
            if fail_download:
                raise subprocess.CalledProcessError(1, command)
            options["stdout"].write(command[-1].encode())
            return subprocess.CompletedProcess(command, 0)

        staged = []

        def stage(baseline, cache, destination):
            self.assertTrue(baseline.read_bytes().endswith(f"/{ARTIFACTS[0][0]}/zip".encode()))
            self.assertTrue(cache.read_bytes().endswith(f"/{ARTIFACTS[1][0]}/zip".encode()))
            staged.append(destination)

        with patch.dict(os.environ, {"GITHUB_EVENT_NAME": "pull_request"}):
            result = prepare_from_github("owner/repo", Path(root), run=run, stage=stage)
        return result, calls, staged

    def test_present_uses_exact_artifacts_and_cleans_downloads(self):
        with tempfile.TemporaryDirectory() as root:
            result, calls, staged = self.simulate(root, inventory())
            self.assertTrue(result)
            self.assertEqual(len(calls), 3)
            self.assertEqual(staged, [Path(root) / "pinned-pr-deps"])
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_expired_or_removed_leave_the_canonical_build_inputs_untouched(self):
        expired = inventory()
        expired["artifacts"][1]["expired"] = True
        removed = inventory()
        removed["artifacts"].pop()
        removed["total_count"] -= 1
        for report in [expired, removed]:
            with self.subTest(report=report), tempfile.TemporaryDirectory() as root:
                result, calls, staged = self.simulate(root, report)
                self.assertFalse(result)
                self.assertEqual(len(calls), 1)
                self.assertEqual(staged, [])
                self.assertEqual(list(Path(root).iterdir()), [])

    def test_integrity_errors_do_not_fall_back(self):
        report = inventory()
        report["artifacts"][1]["digest"] = "sha256:" + "f" * 64
        with self.assertRaisesRegex(ValueError, "digest"):
            available_artifacts(report)
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaises(subprocess.CalledProcessError):
                self.simulate(root, inventory(), fail_download=True)
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_rejects_non_pr_use(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {"GITHUB_EVENT_NAME": "push"}):
            with self.assertRaisesRegex(ValueError, "PR builds"):
                prepare_from_github("owner/repo", Path(root))


if __name__ == "__main__":
    unittest.main()
