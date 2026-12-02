import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from gradle_dependency_cache import stage, validate


class CacheTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.source = self.root / "source"
        self.dest = self.root / "dest"
        self.baseline = self.root / "verification-metadata.xml"
        self.artifact = self.source / "files-2.1" / "fixture" / "library" / "1" / "sha1" / "library-1.jar"
        self.artifact.parent.mkdir(parents=True)
        self.artifact.write_bytes(b"fixture")
        digest = hashlib.sha256(b"fixture").hexdigest()
        self.baseline.write_text(f"""<verification-metadata xmlns="https://schema.gradle.org/dependency-verification">
          <configuration><verify-metadata>true</verify-metadata></configuration>
          <components><component group="fixture" name="library" version="1">
          <artifact name="library-1.jar"><sha256 value="{digest}"/></artifact>
          </component></components></verification-metadata>""")
        meta = self.source / "metadata-2.107"
        meta.mkdir()
        (meta / "module-metadata.bin").write_bytes(b"synthetic")
        (meta / "cache.lock").write_bytes(b"skip")
        (self.source / "gc.properties").write_text("skip")

    def test_exact_cache_and_tamper(self):
        self.assertEqual(stage(self.source, self.dest, self.baseline), 1)
        self.assertEqual(validate(self.dest, self.baseline), 1)
        self.assertFalse((self.dest / "modules-2/metadata-2.107/cache.lock").exists())
        copy = self.dest / "modules-2/files-2.1" / self.artifact.relative_to(self.source / "files-2.1")
        copy.write_bytes(b"tamper")
        with self.assertRaises(ValueError):
            validate(self.dest, self.baseline)

    def test_missing_baseline(self):
        self.baseline.unlink()
        with self.assertRaises(ValueError):
            stage(self.source, self.dest, self.baseline)

    def test_unknown_artifact(self):
        self.artifact.with_name("unexpected.jar").write_bytes(b"unexpected")
        with self.assertRaises(ValueError):
            stage(self.source, self.dest, self.baseline)

    def test_omit_unlisted_metadata_only_while_staging(self):
        pom = self.artifact.with_name("library-1.pom")
        pom.write_bytes(b"unused metadata")
        self.assertEqual(stage(self.source, self.dest, self.baseline), 1)
        copied = self.dest / "modules-2/files-2.1" / pom.relative_to(self.source / "files-2.1")
        self.assertFalse(copied.exists())
        copied.write_bytes(pom.read_bytes())
        with self.assertRaises(ValueError):
            validate(self.dest, self.baseline)

    def test_modified_reviewed_metadata_is_not_omitted(self):
        pom = self.artifact.with_name("library-1.pom")
        pom.write_bytes(b"tampered")
        self.baseline.write_text(self.baseline.read_text().replace(
            "</component>", '<artifact name="library-1.pom"><sha256 value="' + "a" * 64
            + '"/></artifact></component>'))
        with self.assertRaises(ValueError):
            stage(self.source, self.dest, self.baseline)

    def test_unknown_component_metadata_is_not_omitted(self):
        pom = self.source / "files-2.1/fixture/unknown/1/sha1/unknown-1.pom"
        pom.parent.mkdir(parents=True)
        pom.write_bytes(b"unknown component")
        with self.assertRaises(ValueError):
            stage(self.source, self.dest, self.baseline)

    def test_symlink(self):
        self.artifact.with_name("link.jar").symlink_to(self.artifact)
        with self.assertRaises(ValueError):
            stage(self.source, self.dest, self.baseline)


if __name__ == "__main__":
    unittest.main()
