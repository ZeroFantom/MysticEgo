import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("candidate", Path(__file__).with_name("verify-candidate.py"))
candidate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(candidate)

class CandidateChecks(unittest.TestCase):
    def test_source_rejects_old_or_mixed_panel_versions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for role in candidate.ROLES:
                p = root / "frontend/apps" / role / "public/release-info.json"
                p.parent.mkdir(parents=True)
                p.write_text(json.dumps({"installed": candidate.TAG}))
            notes = root / "docs/releases/beta7-r3.2.49.md"
            notes.parent.mkdir(parents=True)
            with self.assertRaises(ValueError):
                candidate.source(root, candidate.TAG)
            notes.write_text("Candidate notes")
            candidate.source(root, candidate.TAG)
            (root / "frontend/apps/audit/public/release-info.json").write_text('{"installed":"v1.0.0-beta.7-r3.2.46"}')
            with self.assertRaises(ValueError):
                candidate.source(root, candidate.TAG)

    def test_android_metadata_and_bytes_must_match(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sha = "a" * 40
            apk = root / candidate.APK
            apk.write_bytes(b"synthetic test fixture, not an APK")
            (root / "COMMIT.txt").write_text(sha + "\n")
            (root / "VERSION.txt").write_text(candidate.TAG + "\n")
            (root / "ANDROID-VERSION-CODE.txt").write_text("47\n")
            (root / "SHA256SUMS-android.txt").write_text(hashlib.sha256(apk.read_bytes()).hexdigest() + "  " + candidate.APK + "\n")
            candidate.android(root, candidate.TAG, sha, "47")
            for wrong_sha, wrong_code in [("b" * 40, "47"), (sha, "48"), (sha, "1")]:
                with self.assertRaises(ValueError):
                    candidate.android(root, candidate.TAG, wrong_sha, wrong_code)
            apk.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                candidate.android(root, candidate.TAG, sha, "47")

    def test_extra_file_is_not_allowed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "app-debug.apk").write_bytes(b"debug fixture")
            with self.assertRaises(ValueError):
                candidate.android(root, candidate.TAG, "a" * 40, "47")

if __name__ == "__main__":
    unittest.main()
