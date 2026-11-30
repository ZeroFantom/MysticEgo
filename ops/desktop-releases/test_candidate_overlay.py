import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("overlay", Path(__file__).with_name("candidate-overlay.py"))
overlay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(overlay)

class OverlayChecks(unittest.TestCase):
    def test_removed_source_is_pruned_and_untracked_runtime_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "old").mkdir()
            (root / "old/gone.txt").write_text("deleted source")
            (root / "keep.txt").write_text("previous source")
            (root / "runtime").mkdir()
            (root / "runtime/native.bin").write_bytes(b"fixture")
            report = overlay.prune(root, {"old/gone.txt", "keep.txt"}, {"keep.txt", "new.txt"})
            self.assertFalse((root / "old/gone.txt").exists())
            self.assertTrue((root / "keep.txt").exists())
            self.assertEqual(report["removed"], ["old/gone.txt"])
            self.assertEqual(report["inherited"][0]["path"], "runtime/native.bin")
            self.assertEqual(len(report["inherited"][0]["sha256"]), 64)

    def test_file_directory_transition_prunes_old_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "name").write_text("old")
            overlay.prune(root, {"name"}, {"name/new.txt"})
            self.assertFalse((root / "name").exists())

    def test_unknown_directory_content_blocks_file_replacement(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "name").mkdir()
            (root / "name/old.txt").write_text("old")
            (root / "name/native.bin").write_text("unknown")
            with self.assertRaises(ValueError):
                overlay.prune(root, {"name/old.txt"}, {"name"})
            self.assertTrue((root / "name/native.bin").is_file())

    def test_symlink_and_traversal_are_rejected_without_touching_external_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            top = Path(tmp)
            root = top / "bundle"
            root.mkdir()
            outside = top / "outside"
            outside.write_text("safe")
            (root / "link").symlink_to(outside)
            with self.assertRaises(ValueError):
                overlay.prune(root, {"link"}, set())
            self.assertEqual(outside.read_text(), "safe")
            (root / "link").unlink()
            with self.assertRaises(ValueError):
                overlay.prune(root, {"../outside"}, set())
            self.assertEqual(outside.read_text(), "safe")

if __name__ == "__main__":
    unittest.main()
