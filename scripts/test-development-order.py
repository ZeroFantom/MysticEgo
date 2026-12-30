#!/usr/bin/env python3
"""Offline failure cases for the Markdown development plan."""

from pathlib import Path
import runpy
import unittest


checker = runpy.run_path(str(Path(__file__).with_name("check-development-order.py")))
parse = checker["parse"]
reconcile = checker["reconcile"]
DOCUMENT = """
| № | Группа | После | Задачи | PR | Приёмка |
|---|---|---|---|---|---|
| 01 | P0 · Доступ | — | [#1](https://github.com/ZeroFantom/MysticEgo/issues/1) | — | Отзыв |
| 02 | P1 · Клиент | 01 | — | [#2](https://github.com/ZeroFantom/MysticEgo/pull/2) | Вход |
"""


class OrderTests(unittest.TestCase):
    def test_exact(self):
        plan = parse(DOCUMENT)
        self.assertEqual(plan, {1: "issues", 2: "pull"})
        reconcile(plan, dict(reversed(list(plan.items()))))

    def test_wrong_link_or_kind(self):
        for old, new in (("issues/1", "issues/3"), ("pull/2", "issues/2"),
                         ("ZeroFantom", "mirror"), ("#2", "#1")):
            with self.subTest(new=new), self.assertRaises(ValueError):
                parse(DOCUMENT.replace(old, new))

    def test_invalid_order(self):
        for after in ("02", "03", "01 01", "", "1"):
            with self.subTest(after=after), self.assertRaises(ValueError):
                parse(DOCUMENT.replace("| 01 | —", "| " + after + " | —"))

    def test_duplicates_and_empty(self):
        with self.assertRaises(ValueError):
            parse("")
        with self.assertRaisesRegex(ValueError, "Repeated item"):
            parse(DOCUMENT.replace("#2", "#1").replace("pull/2", "pull/1"))

    def test_live_drift(self):
        for live in ({1: "issues"}, {1: "issues", 2: "pull", 3: "issues"}, {1: "pull", 2: "pull"}):
            with self.subTest(live=live), self.assertRaises(ValueError):
                reconcile(parse(DOCUMENT), live)


if __name__ == "__main__":
    unittest.main()
