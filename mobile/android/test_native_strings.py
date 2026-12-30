"""Offline checks for the native workspace, phone and incoming call preview."""
import re
import unittest
from pathlib import Path
from xml.etree import ElementTree

SOURCE = Path(__file__).parent / "app" / "src"
LANGUAGES = ("ru", "zh", "ko")
FAMILIES = (("main", "workspace"), ("main", "phone"), ("debug", "phone_preview"))


def strings(flavour, family, locale=""):
    folder = "values-" + locale if locale else "values"
    file = SOURCE / flavour / "res" / folder / f"{family}.xml"
    rows = ElementTree.parse(file).getroot().findall("string")
    values = {row.attrib["name"]: "".join(row.itertext()).strip() for row in rows}
    if not values or len(values) != len(rows) or not all(values.values()):
        raise ValueError(f"{file.name}/{locale} contains missing, empty or repeated strings")
    return values


def placeholders(text):
    return sorted(re.findall(r"%(?:\d+\$)?[a-zA-Z]", text))


class NativeStrings(unittest.TestCase):
    def test_labels_and_format_arguments_match(self):
        for flavour, family in FAMILIES:
            reference = strings(flavour, family)
            for locale in LANGUAGES:
                with self.subTest(family=family, locale=locale):
                    translated = strings(flavour, family, locale)
                    self.assertEqual(reference.keys(), translated.keys())
                    for key, base in reference.items():
                        self.assertEqual(placeholders(base), placeholders(translated[key]), key)

    def test_workspace_uses_known_keys(self):
        folder = SOURCE / "main" / "java" / "ru" / "isdarkline" / "mysticego"
        referenced = {key for file in folder.glob("*.java")
                      for key in re.findall(r"R\.string\.(workspace_\w+)", file.read_text(encoding="utf-8"))}
        self.assertEqual(set(strings("main", "workspace")), referenced)


if __name__ == "__main__":
    unittest.main()
