#!/usr/bin/env python3
"""Root-owned local reconciliation; no provider switch or credential rotation."""
import fcntl
import json
from pathlib import Path
import subprocess
import time
from datetime import datetime, timezone
import install

STATUS = Path("/var/lib/mysticego-infrastructure-status")
ENV = Path("/etc/mysticego/orchestra.env")
rows = {}
attempts = {}
history = []
SAFE_REASONS = ("CalledProcessError", "TimeoutExpired", "OSError", "PermissionError", "FileNotFoundError", "ValueError", "RuntimeError", "ResourceDeferred", "ModelPortOccupied", "OtherError")
RETRY_SECONDS = 900
VOICE_UNIT = "mysticego-voice.service"
VOICE_START_GRACE_SECONDS = 300
VOICE_MESSAGES = {
    "VoiceStarting": "Служба распознавания запускается или выполняет штатный повтор. Перезапуск не выполняется.",
    "VoiceStartLimit": "Достигнут лимит запусков voice. Требуется проверка причины и подтверждённое восстановление оператором.",
    "VoiceOomKilled": "Voice завершена из-за нехватки памяти. Проверьте лимиты и доступную RAM.",
    "VoiceProcessFailed": "Процесс voice завершился с ошибкой. Проверьте журнал службы перед повторным запуском.",
    "VoiceStateUnknown": "Состояние службы voice не подтверждено; автоматическое изменение запрещено.",
    "VoiceHealthTimeout": "Voice не ответила на /health после восстановления.",
}
SAFE_REASONS += tuple(VOICE_MESSAGES)


class VoiceRecoveryError(RuntimeError):
    def __init__(self, reason):
        self.reason = reason if reason in VOICE_MESSAGES else "VoiceStateUnknown"
        super().__init__(self.reason)


def safe_reason(error):
    reason = error.reason if isinstance(error, VoiceRecoveryError) else type(error).__name__
    return reason if reason in SAFE_REASONS else "OtherError"

def checked(*args):
    try:
        return subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False

def active(unit):
    return checked("systemctl", "is-active", "--quiet", unit)

def probe(url):
    try:
        return json.loads(install.request(url))
    except (OSError, ValueError):
        return None

def configured(*keys):
    try:
        return any(line.strip().startswith(keys) and line.partition("=")[2].strip().strip('"')
                   for line in ENV.read_text().splitlines())
    except OSError:
        return False

def publish(name, state, message, reason=None):
    previous = rows.get(name, {})
    rows[name] = dict(name=name, state=state, message=message,
                      checkedAt=datetime.now(timezone.utc).isoformat())
    if reason is not None:
        rows[name]["reason"] = reason
    if name in attempts and state in ("degraded", "repairing"):
        rows[name]["lastAttemptAt"] = datetime.fromtimestamp(attempts[name], timezone.utc).isoformat()
        rows[name]["nextRetryAt"] = datetime.fromtimestamp(attempts[name] + RETRY_SECONDS, timezone.utc).isoformat()
    # Keep fresh heartbeats, but only persist state transitions in history.
    fields = ("state", "message", "reason", "lastAttemptAt", "nextRetryAt")
    if any(previous.get(key) != rows[name].get(key) for key in fields):
        history.append(rows[name])
        del history[:-120]
    install.atomic(STATUS / "status.json", json.dumps({"components": list(rows.values()), "history": history}), 0o644)
    install.atomic(STATUS / "attempts.json", json.dumps(attempts))

def repair(name, test, action, message):
    try:
        healthy = test()
    except Exception as error:
        # An inconclusive probe is not permission to mutate a component.
        reason = type(error).__name__
        publish(name, "degraded", "Не удалось выполнить проверку компонента.", reason if reason in SAFE_REASONS else "OtherError")
        return
    if healthy:
        attempts.pop(name, None)
        publish(name, "available", message)
        return
    if time.time() - attempts.get(name, 0) < RETRY_SECONDS:
        previous_reason = rows.get(name, {}).get("reason")
        message = {
            "ResourceDeferred": "Недостаточно свободной памяти или диска. Установка отложена.",
            "ModelPortOccupied": "Порт модели занят другим процессом. Автоматическое замещение запрещено.",
            **VOICE_MESSAGES,
        }.get(previous_reason, "Повторная попытка после паузы; проверьте журнал службы.")
        publish(name, "degraded", message, previous_reason if previous_reason in SAFE_REASONS else None)
        return
    attempts[name] = time.time()
    publish(name, "repairing", "Автоматическое восстановление выполняется.")
    try:
        action()
        if not test():
            raise RuntimeError("health probe failed")
        attempts.pop(name, None)
        publish(name, "available", message)
    except Exception as error:
        reason = safe_reason(error)
        print(name + ": " + reason, flush=True)
        message = {
            "ResourceDeferred": "Недостаточно свободной памяти или диска. Установка отложена.",
            "ModelPortOccupied": "Порт модели занят другим процессом. Автоматическое замещение запрещено.",
            **VOICE_MESSAGES,
        }.get(reason, "Восстановление не завершилось. Проверьте журнал службы.")
        publish(name, "degraded", message, reason)

def lm_role():
    profile = install.ROOT / "lmstudio/role"
    role = profile.read_text().strip() if profile.is_file() else "panel-data"
    if role not in install.MODELS:
        raise ValueError("Unknown managed LM Studio profile.")
    return role


def lm_ready():
    # A downloaded model, embedding, or unrelated loaded LLM is not our worker.
    try:
        alias = install.MODELS[lm_role()][1]
    except (OSError, ValueError):
        return False
    native = probe("http://127.0.0.1:1234/api/v1/models")
    if isinstance(native, dict) and isinstance(native.get("models"), list):
        return any(model.get("type") == "llm" and
                   any(isinstance(instance, dict) and instance.get("id") == alias
                       for instance in (model.get("loaded_instances") or []))
                   for model in native["models"] if isinstance(model, dict))
    legacy = probe("http://127.0.0.1:1234/api/v0/models")
    if isinstance(legacy, dict) and isinstance(legacy.get("data"), list):
        return any(model.get("state") == "loaded" and model.get("type") in ("llm", "vlm")
                   and model.get("id") == alias
                   for model in legacy["data"] if isinstance(model, dict))
    return False


def lm_repair():
    profile = install.ROOT / "lmstudio/role"
    role = lm_role()
    unit = Path("/etc/systemd/system/mysticego-lmstudio.service")
    cli = install.LM_HOME / ".lmstudio/bin/lms"
    if unit.is_symlink():
        raise ValueError("Unexpected LM Studio unit symlink.")
    # Validate/recreate the service home before either restart or installation.
    install.ensure_lm_home()
    install.lmstudio_dependencies()
    if profile.is_file() and unit.is_file() and cli.is_file() and install.lm_cache_present(install.MODELS[role][0]):
        install.run("systemctl", "reset-failed", unit.name, timeout=10)
        install.run("systemctl", "restart", unit.name, timeout=320)
    else:
        # Missing executable/model/definition requires provisioning, not a restart loop.
        if unit.is_file():
            install.run("systemctl", "stop", unit.name, timeout=120)
        install.lmstudio({"role": role})


def postgres():
    method = install.ROOT / "postgres/method"
    if not method.is_file():
        publish("postgres-service", "external", "Сохранена текущая база приложения. Провайдер не меняется.")
        return
    value = method.read_text().strip()
    if value == "native":
        test = lambda: checked("pg_isready", "-p", "55432")
        action = lambda: install.run("pg_ctlcluster", "16", "mysticego", "start", timeout=60)
    elif value == "docker":
        compose = ("docker", "compose", "-f", str(install.ROOT / "postgres/compose.json"))
        test = lambda: checked(*compose, "exec", "-T", "--user", "postgres", "db", "pg_isready", "-p", "55432")
        action = lambda: install.run(*compose, "start", "db", timeout=90)
    else:
        publish("postgres-service", "degraded", "Неизвестный способ установки PostgreSQL.")
        return
    repair("postgres-service", test, action, "Существующая служба PostgreSQL отвечает.")

def voice_ready():
    return probe("http://127.0.0.1:1237/health") == {"status": "ready"}

def voice_dependencies_ready():
    return checked("runuser", "-u", "mysticego-voice", "--", "env",
                   "HOME=/var/lib/mysticego-voice",
                   "/opt/mysticego-voice/venv/bin/python", "-c",
                   "import requests; from faster_whisper import WhisperModel")


def voice_unit_state():
    # Fixed machine-readable metadata, never journal contents or command-line/environment values.
    fields = ("LoadState", "ActiveState", "SubState", "Result", "ExecMainStartTimestampMonotonic")
    try:
        result = subprocess.run(("systemctl", "show", "--no-pager",
                                 *("--property=" + field for field in fields), VOICE_UNIT),
                                capture_output=True, text=True, timeout=10, check=True)
        if len(result.stdout) > 4096:
            raise ValueError()
        values = {}
        for line in result.stdout.splitlines():
            key, sep, value = line.partition("=")
            if not sep or key not in fields or key in values:
                raise ValueError()
            values[key] = value
        if set(values) != set(fields) or values["LoadState"] != "loaded":
            raise ValueError()
        started = int(values["ExecMainStartTimestampMonotonic"])
        if started < 0:
            raise ValueError()
        return values["ActiveState"], values["SubState"], values["Result"], started
    except (OSError, ValueError, subprocess.SubprocessError):
        raise VoiceRecoveryError("VoiceStateUnknown") from None


def voice_state_policy(state, after_repair=False):
    active_state, sub_state, result, started = state
    if result == "oom-kill":
        raise VoiceRecoveryError("VoiceOomKilled")
    if result == "start-limit-hit":
        raise VoiceRecoveryError("VoiceStartLimit")
    if active_state in ("activating", "reloading", "deactivating") or sub_state == "auto-restart":
        raise VoiceRecoveryError("VoiceStarting")
    if active_state == "failed":
        raise VoiceRecoveryError("VoiceProcessFailed")
    if active_state == "active" and sub_state == "running":
        age = time.monotonic() - started / 1_000_000
        if started <= 0 or age < 0:
            raise VoiceRecoveryError("VoiceStateUnknown")
        if age < VOICE_START_GRACE_SECONDS:
            raise VoiceRecoveryError("VoiceStarting")
        if result == "success":
            if after_repair:
                raise VoiceRecoveryError("VoiceHealthTimeout")
            return
    if active_state == "inactive" and sub_state == "dead" and result == "success":
        if after_repair:
            raise VoiceRecoveryError("VoiceHealthTimeout")
        return
    raise VoiceRecoveryError("VoiceStateUnknown")


def voice_repair():
    unit = Path("/etc/systemd/system") / VOICE_UNIT
    if unit.is_symlink():
        raise VoiceRecoveryError("VoiceStateUnknown")
    if unit.is_file():
        state = voice_unit_state()
        # Do not reset systemd's limiter, restart a loading model, or overwrite
        # a failed installation blindly. Terminal failures require operator review.
        voice_state_policy(state)
        if not voice_dependencies_ready():
            raise VoiceRecoveryError("VoiceProcessFailed")
        install.run("systemctl", "restart", VOICE_UNIT, timeout=120)
    else:
        install.run("/bin/bash", str(Path(__file__).with_name("install-voice.sh")), timeout=900)
    for _ in range(45):
        if voice_ready():
            return
        time.sleep(2)
    voice_state_policy(voice_unit_state(), after_repair=True)
    raise VoiceRecoveryError("VoiceHealthTimeout")

def cycle():
    global attempts, rows, history
    STATUS.mkdir(mode=0o755, parents=True, exist_ok=True)
    STATUS.chmod(0o755) # systemd UMask=0077 must not hide the public status directory
    try:
        attempts = json.loads((STATUS / "attempts.json").read_text())
    except (OSError, ValueError):
        attempts = {}
    try:
        previous = json.loads((STATUS / "status.json").read_text())
        rows = {item["name"]: item for item in previous["components"]}
        history = previous.get("history", [])[-120:]
    except (OSError, ValueError, KeyError, TypeError):
        rows = {}
        history = []
    publish("orchestra", "available" if active("mysticego-orchestra.service") else "degraded", "Этот VPS Orchestra.")
    if configured("MYSTICEGO_AUTO_DOCKER=off"):
        publish("docker", "disabled", "Автоматическая установка отключена.")
    else:
        repair("docker", lambda: checked("docker", "info") and checked("docker", "compose", "version"),
               install.docker, "Docker и Compose готовы.")
    postgres()
    if configured("MYSTICEGO_DEFAULT_MODEL=off", "PanelAssistant__Model=", "WorldAI__RemoteWorkers__"):
        publish("lmstudio", "external", "Сохранена заданная конфигурация модели.")
    elif active("mysticego-default-model.service"):
        publish("lmstudio", "repairing", "Первоначальная установка модели выполняется.")
    else:
        repair("lmstudio", lm_ready, lm_repair, "LM Studio сообщает о загруженной модели.")
    if configured("MYSTICEGO_AUTO_VOICE=off", "VoiceTranscription__Endpoint="):
        publish("voice", "external", "Сохранена заданная конфигурация распознавания речи.")
    else:
        repair("voice", voice_ready, voice_repair, "Распознавание речи готово.")

if __name__ == "__main__":
    with open("/run/lock/mysticego-infrastructure.lock", "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit(0)
        cycle()
