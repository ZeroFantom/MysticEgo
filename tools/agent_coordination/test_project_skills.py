"""Check repository skill metadata and local verification targets without running examples."""

import json
from pathlib import Path
import re
import shlex
import unittest


ROOT = Path(__file__).resolve().parents[2]
SKILLS = ROOT / ".agents" / "skills"
# One concrete acceptance check per workflow, independent of the surrounding prose.
CHECKS = {
    "mysticego-vrm": "frontend/scripts/avatar-motion.test.mjs",
    "mysticego-ui-review": "frontend/visual:test",
    "mysticego-clouddesk-lab": "ops/desktop-releases/clouddesk-install-postcheck-smoke.sh",
    "mysticego-release-check": "scripts/project-map.py",
}


class ProjectSkillsTests(unittest.TestCase):
    def read_skill(self, name):
        path = SKILLS / name / "SKILL.md"
        self.assertTrue(path.is_file(), path)
        source = path.read_text(encoding="utf-8")
        match = re.match(r"\A---\n(.*?)\n---\n(.*)\Z", source, re.DOTALL)
        self.assertIsNotNone(match, path)
        return match.groups()

    def test_codex_metadata(self):
        for name in CHECKS:
            with self.subTest(skill=name):
                header, _ = self.read_skill(name)
                # The project uses single-line YAML scalars, not a full YAML parser.
                for field in ("name", "description"):
                    values = re.findall(rf"^{field}:[ \t]*(.*)$", header, re.MULTILINE)
                    self.assertEqual(len(values), 1, field)
                    value = values[0].strip()
                    if value.startswith(("'", '"')):
                        self.assertEqual(value[-1], value[0], field)
                        value = value[1:-1].strip()
                    else:
                        value = re.split(r"(?:^|\s)#", value, maxsplit=1)[0].strip()
                        self.assertNotIn(": ", value, field)
                    self.assertTrue(value, field)
                    if field == "name":
                        self.assertEqual(value, name)

    def test_local_references(self):
        for name in CHECKS:
            with self.subTest(skill=name):
                _, body = self.read_skill(name)
                for target in re.findall(r"`([^\s`]+\.(?:md|ya?ml))`", body):
                    self.assertTrue((ROOT / target).is_file(), target)
                for link in re.findall(r"\]\(([^\s)]+)\)", body):
                    target = link.split("#", 1)[0]
                    if target and not re.match(r"[a-z]+:|//", target, re.IGNORECASE):
                        local = SKILLS / name / target
                        self.assertTrue(local.exists(), link)
                for paths in re.findall(r"`git ls-files ([^`]+)`", body):
                    for target in shlex.split(paths):
                        self.assertTrue((ROOT / target).exists(), target)
                for target in re.findall(r"`python3 (?:-B )?([^\s`]+\.py)\b", body):
                    self.assertTrue((ROOT / target).is_file(), target)

    def verification_targets(self, line):
        words = shlex.split(line, comments=True)
        if words[:2] == ["npm", "--prefix"]:
            folder, *args = words[2:]
            script = args[1] if args[0] == "run" else args[0]
            manifest = ROOT / folder / "package.json"
            scripts = json.loads(manifest.read_text(encoding="utf-8"))["scripts"]
            self.assertTrue(scripts.get(script), (folder, script))
            yield f"{folder}:{script}"
        elif words and words[0] in {"node", "python3", "bash", "dotnet"}:
            for target in words[1:]:
                if target.endswith((".mjs", ".cjs", ".py", ".sh", ".csproj", ".slnx")):
                    self.assertTrue((ROOT / target).is_file(), target)
                    yield target

    def test_verification_examples(self):
        for name, check in CHECKS.items():
            with self.subTest(skill=name):
                _, body = self.read_skill(name)
                targets = set()
                # Inline examples may describe optional files on another branch.
                blocks = re.findall(r"^```(?:sh|bash)\n(.*?)^```$", body, re.MULTILINE | re.DOTALL)
                for block in blocks:
                    for line in block.splitlines():
                        targets.update(self.verification_targets(line))
                self.assertIn(check, targets)


if __name__ == "__main__":
    unittest.main()
