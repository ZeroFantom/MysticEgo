#!/usr/bin/env python3
"""Provision only the selected MysticEgo component. Request JSON never enters command arguments."""
import base64
import ipaddress
import json
import os
from pathlib import Path
import pwd
import re
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path("/opt/mysticego-infrastructure")
STATE = Path("/var/lib/mysticego")
LM_HOME = Path("/var/lib/mysticego-lm")
HEX = re.compile(r"[a-f0-9]{64}")
SERVICES = ("auth", "orchestra", "audit", "global", "local", "agent", "world_ai")
MODELS = {"world": ("qwen/qwen3-4b", "mysticego-world", 4096),
          "panel-data": ("qwen/qwen3-1.7b", "mysticego-panel-data", 4096)}
RFC1918 = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def say(text):
    print(text, flush=True)


def run(*args, quiet=False, **options):
    if quiet:
        options.update(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(args, check=True, **options)


def atomic(path, value, mode=0o600, owner=None):
    fd, name = tempfile.mkstemp(dir=path.parent, prefix="." + path.name + ".")
    try:
        with os.fdopen(fd, "w") as output:
            output.write(value)
        os.chmod(name, mode)
        if owner is not None:
            os.chown(name, owner, -1)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def account(user, home):
    try:
        return pwd.getpwnam(user).pw_uid
    except KeyError:
        run("useradd", "--system", "--user-group", "--create-home", "--home-dir", str(home),
            "--shell", "/usr/sbin/nologin", user)
        return pwd.getpwnam(user).pw_uid


def ensure_lm_home():
    # Factory reset removes LM_HOME but intentionally keeps the system account.
    uid = account("mysticego-lm", LM_HOME)
    entry = pwd.getpwnam("mysticego-lm")
    if entry.pw_uid != uid or Path(entry.pw_dir) != LM_HOME:
        raise ValueError("Unexpected LM Studio service account home.")
    if LM_HOME.is_symlink():
        raise ValueError("LM Studio home must not be a symbolic link.")
    try:
        LM_HOME.mkdir(mode=0o700)
    except FileExistsError:
        if not LM_HOME.is_dir() or LM_HOME.stat().st_uid != uid:
            raise ValueError("Unexpected LM Studio home ownership or type.")
    else:
        os.chown(LM_HOME, uid, entry.pw_gid)
    return uid


def system_packages(*packages, quiet=False):
    run("apt-get", "update", quiet=quiet)
    run("apt-get", "install", "-y", "--no-install-recommends", *packages,
        env={**os.environ, "DEBIAN_FRONTEND": "noninteractive"}, quiet=quiet)


def docker(*, quiet=False):
    if not shutil.which("docker"):
        say("Устанавливаем Docker из репозитория Ubuntu")
        system_packages("docker.io", "docker-compose-v2", quiet=quiet)
    elif subprocess.run(("docker", "compose", "version"), stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL).returncode:
        say("Устанавливаем Docker Compose v2")
        system_packages("docker-compose-v2", quiet=quiet)
    run("systemctl", "enable", "--now", "docker.service", quiet=quiet)
    run("docker", "compose", "version", quiet=quiet)
    run("docker", "info", stdout=subprocess.DEVNULL, quiet=quiet)


class DirectRequest(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, new_url):
        return None


def request(url, token=None):
    headers = {"Authorization": "Bearer " + token} if token else {}
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), DirectRequest())
    with client.open(urllib.request.Request(url, headers=headers), timeout=8) as response:
        return response.read(1024 * 1024)


def wait(url):
    for _ in range(25):
        try:
            request(url)
            return
        except (OSError, ValueError):
            time.sleep(2)
    raise ValueError("Служба не ответила по " + url)


def secret(data, name):
    value = data.get(name) or ""
    if not HEX.fullmatch(value):
        raise ValueError("Нужен ключ из 64 строчных шестнадцатеричных символов.")
    return value


def metrics_source(data):
    uid = pwd.getpwnam("mysticego").pw_uid
    directory = STATE / "orchestra"
    if not directory.is_dir() or directory.is_symlink() or directory.stat().st_uid != uid:
        raise ValueError("На этом сервере не найден стандартный каталог Orchestra.")
    atomic(directory / "monitoring-token", secret(data, "secret") + "\n", owner=uid)
    say("Ключ метрик сохранён. Для удалённого Prometheus укажите этот же ключ.")


def monitoring(data):
    url = (data.get("url") or "").strip()
    scrape = {"job_name": "mysticego", "static_configs": [{"targets": ["127.0.0.1:5500"]}]}
    token = ""
    if url:
        origin = urllib.parse.urlsplit(url)
        if (origin.scheme != "https" or not origin.hostname or origin.username or origin.password or
                origin.path not in ("", "/") or origin.query or origin.fragment):
            raise ValueError("Введите HTTPS-адрес Orchestra без пути.")
        token = secret(data, "secret")
        url = f"https://{origin.netloc}/api/v1/public/metrics-scrape"
        scrape.update(scheme="https", metrics_path="/api/v1/public/metrics-scrape",
                      authorization={"credentials_file": "/etc/prometheus/metrics-token"},
                      static_configs=[{"targets": [origin.netloc]}])
    try:
        sample = request(url or "http://127.0.0.1:5500/metrics", token)
    except OSError:
        raise ValueError("Prometheus не смог прочитать метрики. Проверьте URL и ключ источника.") from None
    if b"mysticego_" not in sample:
        raise ValueError("Источник не вернул метрики MysticEgo.")
    docker()
    directory = ROOT / "monitoring"
    directory.mkdir(parents=True, exist_ok=True)
    shutil.copytree("monitoring", directory, dirs_exist_ok=True)
    for folder in ("provisioning", "dashboards"):
        assets = directory / folder
        assets.chmod(0o755)
        for path in assets.rglob("*"):
            path.chmod(0o755 if path.is_dir() else 0o644)
    atomic(directory / "prometheus.json", json.dumps({"global": {"scrape_interval": "15s"},
           "scrape_configs": [scrape]}), 0o644)
    atomic(directory / "metrics-token", token + "\n", 0o400, owner=65534)
    password = directory / "grafana-password"
    rotate_grafana = not password.exists()
    if rotate_grafana:
        atomic(password, secrets.token_hex(24) + "\n", 0o400, owner=472)
    # Keep the original project volumes when upgrading a prior local Compose stack.
    run("docker", "compose", "--project-directory", str(directory), "-f", str(directory / "compose.yml"),
        "up", "-d", "--force-recreate")
    wait("http://127.0.0.1:9090/-/ready")
    for _ in range(20):
        targets = json.loads(request("http://127.0.0.1:9090/api/v1/targets")).get("data", {})
        if any(row.get("health") == "up" and row.get("labels", {}).get("job") == "mysticego"
               for row in targets.get("activeTargets", [])):
            break
        time.sleep(2)
    else:
        raise ValueError("Prometheus запущен, но цель MysticEgo не в состоянии UP. Откройте страницу /targets.")
    wait("http://127.0.0.1:3000/api/health")
    if rotate_grafana:
        # Grafana on an existing data volume ignores the first-run password setting.
        try:
            encoded = base64.b64encode(("admin:" + password.read_text().strip()).encode()).decode()
            client = urllib.request.build_opener(urllib.request.ProxyHandler({}), DirectRequest())
            with client.open(urllib.request.Request("http://127.0.0.1:3000/api/user",
                    headers={"Authorization": "Basic " + encoded}), timeout=8):
                pass
        except OSError:
            say("Grafana использует пароль из существующего тома. Начальный файл действует для новой установки.")
    say("Prometheus готов на 127.0.0.1:9090, Grafana на 127.0.0.1:3000.")
    say("Grafana: admin. Начальный пароль находится в /opt/mysticego-infrastructure/monitoring/grafana-password.")
    say("Для доступа с ноутбука используйте SSH-перенаправление портов.")



# External monitoring uses the existing HTTPS proxy, never a public raw service port.
CADDY_CONFIG = Path("/etc/caddy/Caddyfile")
MONITORING_BEGIN = "# BEGIN MYSTICEGO MONITORING ACCESS"
MONITORING_END = "# END MYSTICEGO MONITORING ACCESS"
DOMAIN = re.compile(r"(?=.{1,220}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?")
ACCESS_PASSWORD = re.compile(r"[a-f0-9]{32,64}")


def monitoring_access_values(domain, address):
    if not isinstance(domain, str) or not DOMAIN.fullmatch(domain):
        raise ValueError("Укажите домен для внешнего доступа.")
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        raise ValueError("Укажите один публичный IP клиента.") from None
    if not ip.is_global or ip.is_multicast:
        raise ValueError("Укажите один публичный IP клиента.")
    return domain, str(ip)


def split_monitoring_access(config):
    start, end = config.count(MONITORING_BEGIN), config.count(MONITORING_END)
    if start == end == 0:
        return config, ""
    if start != 1 or end != 1:
        raise ValueError("Повреждён управляемый блок мониторинга Caddy.")
    a, b = config.index(MONITORING_BEGIN), config.index(MONITORING_END)
    if a >= b or (a and config[a-1] != "\n"):
        raise ValueError("Повреждён управляемый блок мониторинга Caddy.")
    b += len(MONITORING_END)
    return config[:a] + config[b:], config[a:b]


def monitoring_access_block(domain, address, hashed):
    domain, address = monitoring_access_values(domain, address)
    if not re.fullmatch(r"\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}", hashed):
        raise ValueError("Не удалось создать хеш пароля доступа.")
    mask = 32 if ipaddress.ip_address(address).version == 4 else 128
    parts = [MONITORING_BEGIN, f"# access {domain} {address}"]
    for service, port in (("prometheus", 9090), ("grafana", 3000)):
        parts.append(f"""https://{service}.{domain} {{
    route {{
        @outside {{
            not remote_ip {address}/{mask}
        }}
        respond @outside 403
        basic_auth {{
            metrics {hashed}
        }}
        reverse_proxy 127.0.0.1:{port} {{
            header_up -Authorization
        }}
    }}
}}""")
    return "\n".join(parts + [MONITORING_END]) + "\n"


def monitoring_access_status():
    try:
        if not CADDY_CONFIG.is_file() or CADDY_CONFIG.is_symlink():
            return {"state": "unsupported"}
        _, block = split_monitoring_access(CADDY_CONFIG.read_text())
        if not block:
            return {"state": "disabled"}
        match = re.search(r"^# access ([a-z0-9.-]+) ([0-9a-f:.]+)$", block, re.M)
        if not match:
            return {"state": "unknown"}
        domain, address = monitoring_access_values(*match.groups())
        hashes = re.findall(r"^\s+metrics (\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53})$", block, re.M)
        if len(hashes) != 2 or hashes[0] != hashes[1] or monitoring_access_block(domain, address, hashes[0]).rstrip("\n") != block:
            return {"state": "unknown"}
        active = subprocess.run(("systemctl", "is-active", "--quiet", "caddy.service"), timeout=5).returncode == 0
        return {"state": "configured" if active else "inactive", "domain": domain, "clientIp": address}
    except (OSError, ValueError, subprocess.SubprocessError):
        return {"state": "unknown"}


def monitoring_access(data):
    if not shutil.which("caddy") or not CADDY_CONFIG.is_file() or CADDY_CONFIG.is_symlink():
        raise ValueError("Требуется стандартная конфигурация Caddy на VPS.")
    info = CADDY_CONFIG.stat()
    if info.st_uid != 0 or info.st_mode & 0o022 or info.st_nlink != 1:
        raise ValueError("Небезопасные права файла Caddy.")
    service = subprocess.check_output(("systemctl", "show", "-p", "ExecStart", "--value", "caddy.service"), text=True, timeout=5)
    reload_command = subprocess.check_output(("systemctl", "show", "-p", "ExecReload", "--value", "caddy.service"), text=True, timeout=5)
    if str(CADDY_CONFIG) not in service or str(CADDY_CONFIG) not in reload_command:
        raise ValueError("Требуется стандартная конфигурация Caddy на VPS.")
    run("systemctl", "is-active", "--quiet", "caddy.service", timeout=5)
    original = CADDY_CONFIG.read_text()
    base, old = split_monitoring_access(original)
    mode = data.get("role")
    if mode == "disable":
        if not old:
            say("Внешний доступ уже отключён.")
            return
        updated = base
    elif mode == "enable":
        domain, address = monitoring_access_values(data.get("url"), data.get("cidr"))
        password = data.get("secret") or ""
        if not ACCESS_PASSWORD.fullmatch(password):
            raise ValueError("Нужен пароль из 32–64 строчных шестнадцатеричных символов.")
        wait("http://127.0.0.1:9090/-/ready")
        wait("http://127.0.0.1:3000/api/health")
        hashed = subprocess.check_output(("caddy", "hash-password", "--algorithm", "bcrypt"),
                                         input=password+"\n", text=True, timeout=15).strip()
        updated = base.rstrip("\n") + "\n\n" + monitoring_access_block(domain, address, hashed)
    else:
        raise ValueError("Неизвестный режим доступа к метрикам.")
    def replace_config(value):
        fd, name = tempfile.mkstemp(dir=CADDY_CONFIG.parent, prefix=".mysticego-caddy-")
        try:
            with os.fdopen(fd, "w") as stream:
                stream.write(value)
            os.chown(name, info.st_uid, info.st_gid)
            os.chmod(name, info.st_mode & 0o777)
            run("caddy", "validate", "--config", name, "--adapter", "caddyfile", timeout=30,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if CADDY_CONFIG.read_text() != (original if value == updated else updated):
                raise ValueError("Конфигурация Caddy изменилась. Повторите проверку.")
            os.replace(name, CADDY_CONFIG)
        finally:
            Path(name).unlink(missing_ok=True)
    say("Проверяем конфигурацию HTTPS.")
    replace_config(updated)
    try:
        run("systemctl", "reload", "caddy.service", timeout=30, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        replace_config(original)
        run("systemctl", "reload", "caddy.service", timeout=30, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        raise ValueError("Caddy не принял изменение. Прежняя конфигурация восстановлена.") from None
    say("Внешний доступ настроен. Проверьте DNS, HTTPS и доступ с разрешённого IP." if mode == "enable" else "Внешний доступ отключён.")


def private_ip(value):
    ip = ipaddress.IPv4Address(value)
    if not ip.is_loopback and not any(ip in net for net in RFC1918):
        raise ValueError("Укажите 127.0.0.1 или IPv4 частной сети RFC1918.")
    return ip


POSTGRES_IMAGE = "postgres:17-bookworm"


def postgres_image():
    # Keep Compose's missing-only policy, but never trust a bare, locally assigned tag.
    def official():
        result = subprocess.run(("docker", "image", "inspect", "--format",
                                 "{{range .RepoDigests}}{{println .}}{{end}}", POSTGRES_IMAGE),
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=15)
        return result.returncode == 0 and any(
            re.fullmatch(rb"(?:(?:docker\.io/)?library/)?postgres@sha256:[0-9a-f]{64}", digest)
            for digest in result.stdout.splitlines())

    if official():
        return
    for attempt in range(2):
        try:
            result = subprocess.run(("docker", "pull", POSTGRES_IMAGE), timeout=180,
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        except subprocess.TimeoutExpired as error:
            detail = (error.output or b"").lower() + b" timeout"
        else:
            if not result.returncode:
                if not official():
                    raise ValueError("Не подтверждён источник образа PostgreSQL после загрузки.")
                return
            # Registry errors can contain credentials. Only expose fixed messages.
            detail = result.stdout.lower()
        if re.search(rb"too ?many ?requests|pull rate limit|(?:^|http(?:/[\d.]+)? +|status(?: code)?[: ]+|: )429\b", detail):
            raise ValueError("Docker Hub ограничил загрузку образа PostgreSQL (429). Повторите после сброса лимита.")
        if not re.search(rb"timeout|timed out|deadline exceeded|dial tcp|no such host|temporary failure|"
                         rb"network is unreachable|connection (reset|refused)|unexpected eof", detail):
            raise ValueError("Не удалось загрузить образ PostgreSQL. Проверьте конфигурацию Docker и доступ к реестру.")
        if attempt == 0:
            time.sleep(3)
    raise ValueError("Docker Hub недоступен по сети после двух попыток. Проверьте DNS и соединение.")


def postgres(data):
    try:
        bind = private_ip(data.get("bind") or "127.0.0.1")
        network = ipaddress.IPv4Network(data.get("cidr") or "127.0.0.1/32", strict=True)
    except (TypeError, ValueError):
        raise ValueError("Неверная сетевая конфигурация PostgreSQL. Проверьте частный IPv4 и CIDR.") from None
    if bind.is_loopback and network != ipaddress.IPv4Network("127.0.0.1/32"):
        raise ValueError("Для localhost допустим CIDR 127.0.0.1/32.")
    if not bind.is_loopback and (network.prefixlen < 24 or not any(network.subnet_of(net) for net in RFC1918)):
        raise ValueError("Для VPN или частной сети укажите CIDR клиентов /24–/32.")
    method = "native" if data.get("component") == "postgres-native" else "docker"
    directory = ROOT / "postgres"
    directory.mkdir(parents=True, exist_ok=True)
    config = directory / "network.json"
    network_config = [str(bind), str(network)]
    mode_file = directory / "method"
    previous = mode_file.read_text().strip() if mode_file.exists() else ("docker" if (directory / "compose.json").exists() else method)
    if previous != method:
        raise ValueError("Смена способа установки PostgreSQL требует отдельного переноса данных.")
    if config.exists() and json.loads(config.read_text()) != network_config:
        raise ValueError("PostgreSQL уже установлен с другой сетевой конфигурацией.")
    atomic(mode_file, method + "\n")
    passwords = directory / "credentials.json"
    if passwords.exists():
        values = json.loads(passwords.read_text())
        if not isinstance(values, dict) or not all(isinstance(values.get(role), str) and HEX.fullmatch(values[role])
                                                   for role in (*SERVICES, "admin")):
            raise ValueError("Файл учётных данных PostgreSQL повреждён.")
        if data.get("secret") and data["secret"] != values["auth"]:
            raise ValueError("Для существующей базы укажите прежний ключ Auth или оставьте поле пустым.")
    else:
        values = {role: secrets.token_hex(32) for role in (*SERVICES, "admin")}
        if data.get("secret"):
            values["auth"] = secret(data, "secret")
        atomic(passwords, json.dumps(values))
    atomic(config, json.dumps(network_config))
    if method == "docker":
        try:
            docker(quiet=True)
        except (OSError, subprocess.SubprocessError):
            raise ValueError("Не удалось подготовить Docker и Compose для PostgreSQL.") from None
        atomic(directory / "admin", values["admin"], 0o400, owner=999)
    atomic(directory / "pg_hba.conf", f"local all postgres peer\nlocal all all reject\nhost all all {network} scram-sha-256\n", 0o644)
    if method == "docker":
        compose = {"name": "mysticego-postgres", "services": {"db": {
            "image": POSTGRES_IMAGE, "network_mode": "host", "restart": "unless-stopped",
            "environment": {"POSTGRES_PASSWORD_FILE": "/run/mysticego-password"},
            "command": ["postgres", "-p", "55432", "-c", f"listen_addresses={bind}", "-c",
                        "hba_file=/etc/mysticego-pg_hba.conf"],
            "volumes": ["data:/var/lib/postgresql/data", "./admin:/run/mysticego-password:ro",
                        "./pg_hba.conf:/etc/mysticego-pg_hba.conf:ro"]}}, "volumes": {"data": {}}}
        atomic(directory / "compose.json", json.dumps(compose))
        command = ("docker", "compose", "-f", str(directory / "compose.json"))
        try:
            run(*command, "config", "--quiet", timeout=30, quiet=True)
            postgres_image()
        except (OSError, subprocess.SubprocessError):
            raise ValueError("Проверьте конфигурацию Docker Compose и хранилище образов PostgreSQL.") from None
        try:
            run(*command, "up", "-d", "--pull", "never", timeout=90, quiet=True)
            for _ in range(30):
                if subprocess.run((*command, "exec", "-T", "--user", "postgres", "db", "pg_isready",
                                   "-h", str(bind), "-p", "55432"), timeout=8,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
                    break
                time.sleep(2)
            else:
                raise ValueError("PostgreSQL не прошёл проверку готовности. Проверьте журнал контейнера.")
        except (OSError, subprocess.SubprocessError):
            raise ValueError("Не удалось запустить контейнер PostgreSQL. Проверьте журнал Docker.") from None
        sql_command = (*command, "exec", "-T", "--user", "postgres", "db", "psql", "-p", "55432", "-d", "postgres", "-v", "ON_ERROR_STOP=1")
    else:
        system_packages("postgresql-16", "postgresql-client-16", quiet=True)
        cluster = Path("/etc/postgresql/16/mysticego")
        if not cluster.exists():
            run("pg_createcluster", "16", "mysticego", "--port=55432", "--start-conf=auto", quiet=True)
        atomic(cluster / "pg_hba.conf", (directory / "pg_hba.conf").read_text(), 0o640, owner=pwd.getpwnam("postgres").pw_uid)
        atomic(cluster / "conf.d/mysticego.conf", "port = 55432\nlisten_addresses = '" + str(bind) + "'\npassword_encryption = 'scram-sha-256'\n", 0o644)
        try:
            run("systemctl", "enable", "postgresql.service", quiet=True)
            run("pg_ctlcluster", "16", "mysticego", "restart", quiet=True)
        except (OSError, subprocess.SubprocessError):
            raise ValueError("Не удалось запустить службу PostgreSQL. Проверьте журнал кластера.") from None
        sql_command = ("runuser", "-u", "postgres", "--", "psql", "-h", "/var/run/postgresql", "-p", "55432", "-d", "postgres", "-v", "ON_ERROR_STOP=1")
    setup = []
    for role in SERVICES:
        name = "mysticego_" + role
        password = values[role]
        if not HEX.fullmatch(password):
            raise ValueError("Файл учётных данных PostgreSQL повреждён.")
        setup.extend((f"""SELECT 'CREATE ROLE "{name}" LOGIN PASSWORD ''{password}''' WHERE NOT EXISTS
          (SELECT FROM pg_roles WHERE rolname='{name}') \\gexec""",
            f"""SELECT 'CREATE DATABASE "{name}" OWNER "{name}"' WHERE NOT EXISTS
          (SELECT FROM pg_database WHERE datname='{name}') \\gexec""",
            f'REVOKE CONNECT ON DATABASE "{name}" FROM PUBLIC;'))
    # SQL may contain passwords. Only report whether provisioning succeeded.
    if subprocess.run(sql_command, input="\n".join(setup) + "\n",
                      text=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        raise ValueError("Не удалось подготовить роли и базы PostgreSQL.")
    say(f"PostgreSQL ({method}) готов на {bind}:55432. Созданы отдельные базы и роли: " + ", ".join(SERVICES) + ".")
    say("Учётные данные: /opt/mysticego-infrastructure/postgres/credentials.json (root).")


def auth_postgres(data):
    if any((STATE / file).exists() for file in ("auth.db", "auth.db-wal", "center-id.txt", "orchestra-identity.json")):
        raise ValueError("Обнаружена действующая установка. Перенос Auth требует миграции данных.")
    host = private_ip(data.get("bind") or "127.0.0.1")
    password = secret(data, "secret")
    uid = account("mysticego", STATE)
    connection = f"Host={host};Port=55432;Database=mysticego_auth;Username=mysticego_auth;Password={password};Timeout=5"
    atomic(STATE / "auth-postgres.connection", connection + "\n", owner=uid)
    say("PostgreSQL настроен для первого запуска Auth. SQLite на существующих узлах сохранён.")


def prepare_postgres(data):
    role = data.get("role")
    if role not in SERVICES or role == "world_ai":
        raise ValueError("Выберите роль панели или Auth.")
    if (STATE / "center-id.txt").exists() or (STATE / "auth.db").exists() or (STATE / "auth.db-wal").exists() or (STATE / "orchestra-identity.json").exists() or (STATE / role / "node.db").exists() or (STATE / role / "node.db.audit.db").exists():
        raise ValueError("Обнаружены данные действующего узла. Нужна отдельная миграция.")
    host = private_ip(data.get("bind") or "127.0.0.1")
    supplied = data.get("secret")
    if supplied:
        password = secret(data, "secret")
    elif host.is_loopback:
        credentials = ROOT / "postgres/credentials.json"
        if not credentials.is_file():
            raise ValueError("Укажите пароль роли или сначала установите PostgreSQL на этом VPS.")
        password = json.loads(credentials.read_text())[role]
        if not HEX.fullmatch(password):
            raise ValueError("Некорректный файл учётных данных.")
    else:
        raise ValueError("Для удалённой базы требуется пароль её отдельной роли.")
    if not host.is_loopback and data.get("url") != "private-vpn":
        raise ValueError("Удалённое подключение разрешено только по подтверждённой защищённой частной сети/VPN. Для SSH-туннеля используйте loopback.")
    name = "mysticego_" + role
    if not shutil.which("psql"):
        system_packages("postgresql-client-16")
    result = subprocess.run(("psql", "-X", "-h", str(host), "-p", "55432", "-U", name, "-d", name, "-At", "-v", "ON_ERROR_STOP=1",
                             "-c", "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"),
                            env={**os.environ, "PGPASSWORD": password, "PGCONNECT_TIMEOUT": "5", "PGSSLMODE": "disable"},
                            capture_output=True, text=True, timeout=15)
    if result.returncode:
        raise ValueError("Не удалось подключиться к PostgreSQL. Проверьте сеть, CIDR и пароль роли.")
    if result.stdout.strip() != "0":
        raise ValueError("В базе уже есть таблицы. Для нового узла используйте отдельную пустую базу; повторное подключение требует явного восстановления.")
    directory = Path("/etc/mysticego/database-staging")
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(directory, 0o700)
    connection = f"Host={host};Port=55432;Database={name};Username={name};Password={password};Timeout=5;SSL Mode=Disable"
    target = directory / (role + "-postgres.connection")
    if target.exists() and target.read_text().strip() != connection:
        raise ValueError("Роль уже подготовлена с другими параметрами; измените настройки вручную после проверки.")
    atomic(target, connection + "\n")
    say(f"Подготовлено подключение {role} к PostgreSQL {host}:55432. Пароль сохранён только на целевом VPS.")


def lmstudio_dependencies():
    """Install the required llmster runtime dependency before running its installer."""
    missing = []
    for package in ("libatomic1", "libgomp1"):
        result = subprocess.run(("dpkg-query", "-W", "-f=${Status}", package),
                                capture_output=True, text=True, timeout=10)
        if result.returncode != 0 or result.stdout.strip() != "install ok installed":
            missing.append(package)
    if not shutil.which("curl"):
        missing.extend(("curl", "ca-certificates"))
    if missing:
        say("Устанавливаем зависимости LM Studio: " + ", ".join(missing))
        system_packages(*missing)


class ResourceDeferred(RuntimeError):
    pass


class ModelPortOccupied(RuntimeError):
    pass


def lm_port_occupied():
    # Any listener, including a non-LM HTTP service, is a conflict.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as connection:
        connection.settimeout(2)
        return connection.connect_ex(("127.0.0.1", 1234)) == 0


def lm_provisioning_capacity(role):
    # Conservative headroom for unpack/download, not a guarantee of model fit.
    # Do not configure swap, kill another service or change the selected model.
    fields = dict(line.split(":", 1) for line in Path("/proc/meminfo").read_text().splitlines() if ":" in line)
    available = int(fields["MemAvailable"].split()[0]) * 1024
    required_disk = (5 if role == "world" else 3) * 1024**3
    if available < 2 * 1024**3 or shutil.disk_usage(LM_HOME).free < required_disk:
        raise ResourceDeferred("Insufficient memory or disk for model provisioning.")


def lm_cache_present(model):
    family = model.split("/", 1)[1]
    model_folder = LM_HOME / ".lmstudio/models"
    return any(path.is_file() and path.stat().st_size > 0 and family in path.parent.name.lower()
               and "q4_k_m" in path.name.lower() for path in model_folder.glob("*/*/*.gguf"))


def lmstudio(data):
    role = data.get("role") or "panel-data"
    if role not in MODELS:
        raise ValueError("Выберите профиль модели: world или panel-data.")
    model, alias, context = MODELS[role]
    uid = ensure_lm_home()
    state = ROOT / "lmstudio"
    state.mkdir(parents=True, exist_ok=True)
    profile = state / "role"
    if profile.exists() and profile.read_text().strip() != role:
        raise ValueError("Этот сервер уже использует другой профиль LM Studio.")
    command = ("runuser", "-u", "mysticego-lm", "--", "env", f"HOME={LM_HOME}")
    cli = LM_HOME / ".lmstudio/bin/lms"
    cached = lm_cache_present(model)
    if not cli.is_file() or not cached:
        lm_provisioning_capacity(role)
    if (not profile.exists() or not cached) and lm_port_occupied():
        raise ModelPortOccupied("LM Studio port 1234 is occupied.")
    lmstudio_dependencies()
    if not cli.is_file():
        say("Устанавливаем LM Studio llmster под отдельным пользователем")
        with tempfile.NamedTemporaryFile() as install:
            run("curl", "-fsSL", "--proto", "=https", "--max-time", "120",
                "-o", install.name, "https://lmstudio.ai/install.sh")
            os.chown(install.name, uid, -1)
            run(*command, "bash", install.name, stdin=subprocess.DEVNULL)
    if not profile.exists() or not cached:
        # A retained role file is not proof the model survived a partial deletion.
        run(*command, str(cli), "daemon", "up")
        try:
            if not cached:
                say(f"Скачиваем модель {model}")
                run(*command, str(cli), "get", model + "@q4_k_m", "--gguf", "--yes", stdin=subprocess.DEVNULL)
        finally:
            run(*command, str(cli), "daemon", "down")
        atomic(profile, role + "\n")
    unit = f"""[Unit]
Description=MysticEgo LM Studio model worker
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
RemainAfterExit=yes
User=mysticego-lm
Environment=HOME={LM_HOME}
ExecStartPre={cli} daemon up
ExecStartPre={cli} load {model} --identifier {alias} --context-length {context} --yes
ExecStart={cli} server start --port 1234 --bind 127.0.0.1
ExecStop={cli} daemon down
TimeoutStartSec=300
[Install]
WantedBy=multi-user.target
"""
    atomic(Path("/etc/systemd/system/mysticego-lmstudio.service"), unit, 0o644)
    run("systemctl", "daemon-reload")
    run("systemctl", "enable", "--now", "mysticego-lmstudio.service")
    wait("http://127.0.0.1:1234/v1/models")
    payload = json.loads(request("http://127.0.0.1:1234/v1/models"))
    if alias not in {row.get("id") for row in payload.get("data", [])}:
        raise ValueError("API LM Studio не вернул ID выбранной модели.")
    say(f"LM Studio готов на 127.0.0.1:1234, модель {alias}.")
    say("Файлы GGUF можно перенести и импортировать через lms import.")


def model_connect(data):
    role = data.get("role") or "panel-data"
    if role not in MODELS:
        raise ValueError("Выберите профиль модели.")
    url = urllib.parse.urlsplit(data.get("url") or "http://127.0.0.1:1234")
    if url.scheme != "http" or url.hostname != "127.0.0.1" or not url.port or url.path not in ("", "/") or (
            url.username or url.password or url.query or url.fragment):
        raise ValueError("Укажите http://127.0.0.1:PORT. Для отдельного сервера используйте SSH-туннель.")
    address = f"http://127.0.0.1:{url.port}"
    alias = MODELS[role][1]
    try:
        models = json.loads(request(address + "/v1/models")).get("data", [])
        if not any(item.get("id") == alias for item in models):
            raise ValueError("LM Studio не загрузил модель " + alias)
        original_node = json.loads(request("http://127.0.0.1:5500/health/live"))["node"]
    except OSError:
        raise ValueError("Не удалось подтвердить доступ к Orchestra и серверу модели.") from None
    config = Path("/etc/mysticego/orchestra.env")
    original = config.read_text()
    key = "WorldAI__RemoteWorkers__" + ("World" if role == "world" else "Panels") + "__"
    lines = [line for line in original.splitlines() if not line.startswith(key)]
    lines.extend((key + "Url=" + address, key + "Model=" + alias, key + "Role=" + role, key + "Slots=1"))
    updated = "\n".join(lines) + "\n"
    if updated == original:
        say(f"Модель {alias} уже подключена.")
        return
    atomic(config, updated)
    try:
        run("systemctl", "restart", "mysticego-orchestra.service")
        wait("http://127.0.0.1:5500/health/live")
        if json.loads(request("http://127.0.0.1:5500/health/live"))["node"] != original_node:
            raise ValueError("После перезапуска изменился ID Orchestra.")
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        atomic(config, original)
        run("systemctl", "restart", "mysticego-orchestra.service")
        raise ValueError("Orchestra не прошла проверку. Прежние настройки восстановлены.") from None
    say(f"Модель {alias} подключена к Orchestra. Роль: {role}.")


def install_runner(_):
    for name in ("install.sh", "install.py", "run-web.sh"):
        if not Path(name).is_file() or Path(name).is_symlink():
            raise ValueError("Обновите веб-установщик из CloudDesk.")
    target = ROOT / "runner"
    target.mkdir(parents=True, exist_ok=True)
    for name in ("install.sh", "install.py", "run-web.sh"):
        atomic(target / name, Path(name).read_text(), 0o700)
    shutil.copytree("monitoring", target / "monitoring", dirs_exist_ok=True)
    say("Веб-установщик подготовлен. Добавьте ограниченный SSH-ключ и имя сервера в Orchestra.")


def main():
    data = json.loads(Path("request.json").read_text())
    actions = {"docker": lambda _: docker(), "metrics-source": metrics_source, "monitoring": monitoring, "monitoring-access": monitoring_access,
               "postgres": postgres, "postgres-native": postgres, "prepare-postgres": prepare_postgres, "auth-postgres": auth_postgres, "lmstudio": lmstudio, "model-connect": model_connect, "web-runner": install_runner}
    action = actions.get(data.get("component"))
    if not action:
        raise ValueError("Неизвестный компонент.")
    action(data)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, ResourceDeferred, ModelPortOccupied) as error:
        say(str(error))
        raise SystemExit(1)
    except (OSError, subprocess.SubprocessError):
        say("Шаг установки завершился ошибкой. Проверьте журнал выбранной службы на VPS.")
        raise SystemExit(1)
