import unittest
from gradle_retry import build, retryable, verified_metadata
from pathlib import Path
from tempfile import TemporaryDirectory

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

    def test_only_the_fixed_offline_mini_debug_suite_is_allowed(self):
        suite = [":mini:testDebugUnitTest", ":mini:lintDebug", ":mini:assembleDebug"]
        self.assertEqual(build(suite, run=lambda tasks: (0, "") if tasks == suite else (1, "")), 0)
        for invalid in [suite[1:], [":mini:assembleRelease"], suite + [":app:assembleRelease"]]:
            with self.assertRaises(ValueError):
                build(invalid, run=lambda _: self.fail("unexpected Gradle call"))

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


class VerifiedRetryTests(unittest.TestCase):
    def test_metadata(self):
        data = """<verification-metadata xmlns="https://schema.gradle.org/dependency-verification">
          <configuration><verify-metadata>true</verify-metadata><verify-signatures>false</verify-signatures></configuration>
          <components><component group="fixture" name="library" version="1">
          <artifact name="library-1.jar"><sha256 value="CHECKSUM"/></artifact>
          </component></components></verification-metadata>""".replace("CHECKSUM", "a" * 64)
        with TemporaryDirectory() as folder:
            path = Path(folder) / "verification-metadata.xml"
            self.assertFalse(verified_metadata(path))
            path.write_text(data)
            self.assertTrue(verified_metadata(path))
            for invalid in [data.replace("true", "false"),
                            data.replace("</configuration>", "<trusted-artifacts/></configuration>"),
                            data.replace("a" * 64, "bad"),
                            data.replace("</artifact>", '<sha256 value="' + "b" * 64 + '"/></artifact>'),
                            data.replace("<components>", "<components><component/>")]:
                path.write_text(invalid)
                with self.assertRaises(ValueError):
                    verified_metadata(path)

    def test_strict_canonical_retry_after_rate_limit(self):
        tasks = [":app:testDebugUnitTest", ":app:assembleRelease"]
        strict = ["--dependency-verification", "strict", *tasks]
        calls = []
        outcomes = iter([(1, LOG), (0, "")])
        def run(args):
            calls.append(args)
            return next(outcomes)
        self.assertEqual(build(tasks, run=run, verified=True, sleep=lambda _: None, jitter=lambda: 0), 0)
        self.assertEqual(calls, [strict, strict])

    def test_strict_retry_exhausted(self):
        calls = []
        def run(args):
            calls.append(args)
            return 1, LOG
        self.assertEqual(build([":app:assembleRelease"], run=run, verified=True, sleep=lambda _: None, jitter=lambda: 0), 1)
        self.assertEqual(len(calls), 3)
        with self.assertRaises(ValueError):
            build(["--dependency-verification=off"], run=run, verified=True)

    def test_offline_cache_requires_baseline(self):
        with self.assertRaises(ValueError):
            build([":app:assembleRelease"], run=lambda _: self.fail("unexpected Gradle call"),
                  offline_cache=True)

    def test_offline_cache_is_strict_and_terminal(self):
        tasks = [":app:testDebugUnitTest", ":app:lintRelease", ":app:assembleRelease"]
        for code in (0, 1, 2):
            with self.subTest(code=code):
                calls = []
                def run(args):
                    calls.append(args)
                    return code, LOG
                self.assertEqual(build(tasks, run=run, verified=True, offline_cache=True,
                                       sleep=lambda _: self.fail("offline retry")), code)
                self.assertEqual(calls, [["--offline", "--rerun-tasks", "--no-build-cache",
                                          "--dependency-verification", "strict", *tasks]])

    def test_actual_failure_does_not_switch(self):
        calls = []
        def run(args):
            calls.append(args)
            return 2, "Dependency verification failed"
        self.assertEqual(build([":app:assembleRelease"], run=run, verified=True), 2)
        self.assertEqual(len(calls), 1)


if __name__ == "__main__":
    unittest.main()
