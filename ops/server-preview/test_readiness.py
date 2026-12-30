"""Simulate slow first start and dead processes without waiting in real time."""
import os
from unittest import TestCase, main, mock

from bootstrap import startup_timeout, wait_for_start


class Launch(TestCase):
    def setUp(self):
        self.elapsed = 0

    def sleep(self, seconds):
        self.elapsed += seconds

    def wait(self, at, child=None):
        def probe():
            if self.elapsed < at:
                raise ConnectionRefusedError()
            return "ready"
        return wait_for_start(probe, child, clock=lambda: self.elapsed, sleep=self.sleep)

    @mock.patch.dict(os.environ, {}, clear=True)
    def test_slow_kubuntu(self):
        self.assertEqual(startup_timeout(), 120)
        self.assertEqual(self.wait(42), "ready")
        self.assertEqual(self.elapsed, 42)

    @mock.patch.dict(os.environ, MYSTICEGO_PREVIEW_TIMEOUT="180")
    def test_extended(self):
        self.assertEqual(self.wait(164), "ready")
        self.assertEqual(self.elapsed, 164)

    @mock.patch.dict(os.environ, MYSTICEGO_PREVIEW_TIMEOUT="15")
    def test_bound(self):
        with self.assertRaises(TimeoutError):
            self.wait(16)
        self.assertEqual(self.elapsed, 15)

    def test_bad_limit(self):
        for raw in ["14", "-1", "nan", "6000", "120.0", ""]:
            with mock.patch.dict(os.environ, MYSTICEGO_PREVIEW_TIMEOUT=raw), self.assertRaises(ValueError):
                startup_timeout()

    def test_process_exit(self):
        child = mock.Mock()
        child.poll.side_effect = [None, 1]
        with self.assertRaisesRegex(RuntimeError, "exited"):
            self.wait(42, child)
        self.assertLess(self.elapsed, 1)


if __name__ == "__main__":
    main()
