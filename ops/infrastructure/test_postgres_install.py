import contextlib
import io
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import install


class PostgresInstall(unittest.TestCase):
    digest = b"docker.io/library/postgres@sha256:" + b"f" * 64
    secret = "a" * 64
    private = b"https://registry:private-token@example.invalid/ Host=db;Password=private-key"

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.commands = []
        self.cache = None
        self.after_pull = self.digest
        self.failures = []
        self.fail_command = None
        self.output = io.StringIO()
        self.enterContext(contextlib.redirect_stdout(self.output))
        self.enterContext(contextlib.redirect_stderr(self.output))
        self.enterContext(patch.object(install, "ROOT", self.root))
        self.enterContext(patch.object(install.shutil, "which", return_value="/usr/bin/docker"))
        self.enterContext(patch.object(install.os, "chown"))
        self.enterContext(patch.object(install.subprocess, "run", side_effect=self.command))
        self.sleep = self.enterContext(patch.object(install.time, "sleep"))

    def command(self, args, **options):
        self.commands.append(args)
        self.assertIn(options.get("stdout"), (subprocess.DEVNULL, subprocess.PIPE))
        self.assertIn(options.get("stderr"), (subprocess.DEVNULL, subprocess.STDOUT))
        self.assertNotIn(self.secret, " ".join(args))
        code = int(self.fail_command in args)
        output = self.private
        if "inspect" in args:
            self.assertEqual(args[-1], "postgres:17-bookworm")
            code, output = (1, b"") if self.cache is None else (0, self.cache)
        elif "pull" in args:
            self.assertEqual(args, ("docker", "pull", "postgres:17-bookworm"))
            self.assertLessEqual(options["timeout"], 180)
            if self.failures:
                failure = self.failures.pop(0)
                if failure is None:
                    raise subprocess.TimeoutExpired(args, 180, output=self.private)
                code, output = 1, failure + b" " + self.private
            else:
                self.cache = self.after_pull
        elif "up" in args:
            self.assertEqual(args[-2:], ("--pull", "never"))
        elif "psql" in args:
            self.assertIn(self.secret, options["input"])
        if code and options.get("check"):
            raise subprocess.CalledProcessError(code, args, stderr=self.private)
        return subprocess.CompletedProcess(args, code, stdout=output)

    def count(self, command):
        return sum(command in args for args in self.commands)

    def provision(self, component="postgres", **data):
        install.postgres(dict(component=component, secret=self.secret, **data))

    def rejected(self, reason, **data):
        with self.assertRaisesRegex(ValueError, reason) as error:
            self.provision(**data)
        self.assertNotRegex(str(error.exception) + self.output.getvalue(), "private-|Host=db|" + self.secret)

    def test_quota_never_retries_or_starts(self):
        for error in (b"toomanyrequests: pull rate limit", b"429 Too Many Requests", b"HTTP/1.1 429"):
            with self.subTest(error=error):
                self.commands.clear()
                self.failures = [error]
                self.rejected("Docker Hub.*429")
                self.assertEqual(self.count("pull"), 1)
                self.assertEqual(self.count("up") + self.count("psql"), 0)
                self.sleep.assert_not_called()

    def test_network_is_bounded_and_auth_failure_is_not_retried(self):
        self.failures = [b"Downloading 429 MB\ndial tcp: no such host", None]
        self.rejected("недоступен по сети")
        self.assertEqual(self.count("pull"), 2)
        self.sleep.assert_called_once()
        self.failures = [b"unauthorized"]
        self.rejected("конфигурацию Docker")
        self.assertEqual(self.count("pull"), 3)
        self.assertEqual(self.count("up"), 0)

    def test_transient_failure_then_cached_reinstall_preserves_credentials(self):
        self.failures = [b"TLS handshake timeout"]
        self.provision()
        credentials = self.root / "postgres/credentials.json"
        original = credentials.read_bytes()
        self.provision()
        self.assertEqual(credentials.read_bytes(), original)
        self.assertEqual(self.count("pull"), 2)
        self.assertEqual(self.count("psql"), 2)
        self.assertNotIn(self.secret, self.output.getvalue())
        self.rejected("Смена способа", component="postgres-native")

    def test_untrusted_local_tag_requires_verified_pull(self):
        self.cache = b"other.registry/library/postgres@sha256:" + b"f" * 64
        self.after_pull = b"local/postgres@sha256:" + b"e" * 64
        self.rejected("Не подтверждён источник")
        self.assertEqual(self.count("pull"), 1)
        self.assertEqual(self.count("up"), 0)

    def test_configuration_start_and_readiness_are_distinct(self):
        self.rejected("сетевая конфигурация", bind=self.secret)
        self.assertFalse(self.commands)
        self.fail_command = "config"
        self.rejected("конфигурацию Docker Compose")
        self.assertEqual(self.count("inspect"), 0)
        self.cache = b"postgres@sha256:" + b"c" * 64
        self.fail_command = "up"
        self.rejected("запустить контейнер")
        self.fail_command = "pg_isready"
        self.rejected("проверку готовности")
        self.assertEqual(self.count("pg_isready"), 30)
        self.assertEqual(self.count("pull") + self.count("psql"), 0)
        self.fail_command = "psql"
        self.rejected("подготовить роли")

    def test_native_uses_no_registry(self):
        cluster = self.root / "cluster"
        (cluster / "conf.d").mkdir(parents=True)
        def local_path(name):
            return cluster if name == "/etc/postgresql/16/mysticego" else Path(name)
        with patch.object(install, "Path", local_path), patch.object(install.pwd, "getpwnam"):
            self.fail_command = "pg_ctlcluster"
            self.rejected("запустить службу", component="postgres-native")
            self.fail_command = None
            self.provision(component="postgres-native")
        self.assertEqual(self.count("docker"), 0)
        self.assertEqual(self.count("psql"), 1)
