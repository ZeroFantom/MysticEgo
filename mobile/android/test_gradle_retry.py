import unittest
from gradle_retry import build, retryable

CAUSE = ("Could not GET 'https://repo.maven.apache.org/maven2/a/b/1/b-1.pom'. "
         "Received status code 429 from server: Too Many Requests")
LOG = "\n".join([
    "FAILURE: Build failed with an exception.",
    "* What went wrong:",
    "A problem occurred configuring root project 'MysticEgoMobile'.",
    "> Could not resolve all artifacts for configuration 'classpath'.",
    "   > Could not resolve a:b:1.",
    "     Required by:",
    "         root project :",
    "      > Could not get resource 'https://repo.maven.apache.org/maven2/a/b/1/b-1.pom'.",
    "         > " + CAUSE,
    "> There are 24 more failures with identical causes.",
    "* Try:",
    "BUILD FAILED in 2m 53s",
])


class RetryTests(unittest.TestCase):
    def simulate(self, results):
        calls, delays = [], []
        pending = iter(results)
        tasks = [":app:testDebugUnitTest", ":app:lintDebug", ":app:assembleRelease"]

        def run(actual):
            self.assertEqual(actual, tasks)
            calls.append(actual)
            return next(pending)

        status = build(tasks, run=run, sleep=delays.append, jitter=lambda: 0)
        return status, len(calls), delays

    def test_success(self):
        self.assertEqual(self.simulate([(0, "")]), (0, 1, []))

    def test_retry_success(self):
        self.assertTrue(retryable(LOG))
        self.assertEqual(self.simulate([(1, LOG), (0, "")]), (0, 2, [15]))

    def test_exhausted(self):
        self.assertEqual(self.simulate([(1, LOG)] * 3), (1, 3, [15, 30]))

    def test_non_network_and_mixed_failure(self):
        variants = [
            LOG.replace("429", "404"),
            LOG.replace("repo.maven.apache.org", "example.org"),
            LOG.replace("* Try:", "   > Could not resolve c:d:2.\n      > Could not find c:d:2.\n* Try:"),
            LOG.replace("* Try:", "   > Could not resolve c:d:2.\n* Try:"),
            LOG.replace("* Try:", "* What went wrong:\nCompilation failed.\n* Try:"),
            "> Task :app:testDebugUnitTest FAILED\n" + LOG,
            "Execution failed for task ':app:lintDebug'.\n" + LOG,
            LOG.replace("classpath", "debugRuntimeClasspath"),
            "",
        ]
        for variant in variants:
            with self.subTest(log=variant):
                self.assertFalse(retryable(variant))
                self.assertEqual(self.simulate([(2, variant)]), (2, 1, []))

    def test_retry_followed_by_actual_failure(self):
        self.assertEqual(self.simulate([(1, LOG), (2, "Compilation failed")]), (2, 2, [15]))


if __name__ == "__main__":
    unittest.main()
