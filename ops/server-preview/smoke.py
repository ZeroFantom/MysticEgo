"""Exercise the assembled Linux package over loopback, with two disposable Audit accounts."""
import contextlib
import json
import os
import pathlib
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

DESKTOP, FIRST = "Проверка с компьютера", "Первое сообщение принято"
MOBILE, SECOND = "Проверка с телефона", "Оба сообщения получены"
MESSAGES = [DESKTOP, FIRST, MOBILE, SECOND]


@contextlib.contextmanager
def model_fixture():
    # Bind first. If port 1234 is busy, do not send any test data to its occupant.
    fixture = pathlib.Path(__file__).with_name("model-fixture.mjs")
    with subprocess.Popen(["node", fixture], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as child:
        child.stdin.write(json.dumps(MESSAGES) + "\n")
        child.stdin.flush()
        if child.stdout.readline().strip() != "ready":
            raise RuntimeError("Could not start the isolated model fixture")
        try:
            yield
        finally:
            child.stdin.close()
            child.wait(timeout=10)


bundle = pathlib.Path(sys.argv[1]).resolve()
base = "http://127.0.0.1:5500"
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def desktop_chat(token, clear=False):
    subprocess.run(["node", pathlib.Path(__file__).with_name("desktop-chat.mjs")],
                   input=json.dumps(dict(token=token, messages=MESSAGES, clear=clear)),
                   text=True, check=True, timeout=40)


def desktop_window(root, accounts):
    key, cert = str(root / "loopback.key"), str(root / "loopback.crt")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
                    "-keyout", key, "-out", cert], check=True, stderr=subprocess.DEVNULL)
    env = dict(os.environ, NODE_EXTRA_CA_CERTS=cert, LOCALAPPDATA=str(root / "station"),
               XDG_DATA_HOME=str(root / "station"), XDG_CONFIG_HOME=str(root / "config"),
               XDG_CACHE_HOME=str(root / "cache"))
    subprocess.run([os.environ["ELECTRON_BINARY"], pathlib.Path(__file__).with_name("audit-desktop.cjs")],
                   input=json.dumps(dict(accounts=accounts, messages=MESSAGES, key=key, cert=cert)),
                   text=True, env=env, check=True, timeout=65)


def call(method, path, expected=200, body=None, token=None, retry=True):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    try:
        response = opener.open(request, timeout=10)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        if response.status == 429 and method == "GET" and retry:
            delay = int(response.headers.get("Retry-After", "1"))
            if 1 <= delay <= 5:
                response.close()
                time.sleep(delay)
                return call(method, path, expected, body, token, retry=False)
        if response.status != expected:
            raise RuntimeError(f"{method} {path}: expected {expected}, got {response.status}")
        if "application/json" in response.headers.get("Content-Type", ""):
            return json.load(response)
        return response.read()


@contextlib.contextmanager
def running(root):
    with (root / "service.log").open("ab") as log:
        server = subprocess.Popen([bundle / "run.sh", "https://preview.invalid", root / "data"],
                                  stdout=log, stderr=subprocess.STDOUT)
        try:
            for attempt in range(100):
                if server.poll() is not None:
                    raise RuntimeError("Packaged service exited at startup")
                try:
                    live = call("GET", "/health/live")
                    assert live["node"] == (root / "data/node-id").read_text().strip()
                    docs = call("GET", "/api/auth/audit/registration-documents")
                    break
                except (OSError, RuntimeError):
                    time.sleep(.3)
            else:
                raise RuntimeError("Packaged services failed their readiness check")
            yield live["node"], docs
        finally:
            server.terminate()
            server.wait(timeout=30)


desktop_ui = "--desktop" in sys.argv[2:]
browser = desktop_ui or "--browser" in sys.argv[2:]
with tempfile.TemporaryDirectory(prefix="mysticego-preview-smoke-") as tmp, (
    model_fixture() if browser else contextlib.nullcontext()
):
    root = pathlib.Path(tmp)
    history = "/api/v1/assistant/workbench/history"
    persona = "/api/v1/assistant/persona"
    with running(root) as (node_id, docs):
        assert b"<html" in call("GET", "/audit-portal/assistant").lower()
        assert b"synthetic" in call("GET", "/preview-privacy.txt").lower()
        accounts, credentials = [], []
        for _ in range(2):
            account = {"login": "test-" + secrets.token_hex(5), "password": secrets.token_urlsafe(32) + "Aa1!"}
            call("POST", "/api/auth/audit/register", 201, account | {
                "nickname": "Preview fixture", "termsVersion": docs["terms"]["version"],
                "privacyVersion": docs["privacy"]["version"], "licenseVersion": docs["license"]["version"],
                "permissionPolicyVersion": docs["permissionPolicyVersion"], "enabledScopes": []})
            accounts.append(account)
            credentials.append(call("POST", "/api/auth/login", body=account))

        desktop, other = credentials
        second = call("POST", "/api/auth/login", body=accounts[0])
        for session in (desktop, second, other):
            assert call("GET", history, token=session["accessToken"]) == []
        # Persist an identifiable setting even when this host has no LM.
        profile = call("GET", persona, token=desktop["accessToken"])
        profile["name"] = "Preview-" + secrets.token_hex(4)
        call("PUT", persona, body=profile, token=desktop["accessToken"])
        assert call("GET", persona, token=second["accessToken"])["name"] == profile["name"]
        assert call("GET", persona, token=other["accessToken"])["name"] != profile["name"]
        transcript = []
        if browser:
            desktop_chat(desktop["accessToken"])
            transcript = call("GET", history, token=desktop["accessToken"])
            assert [entry["text"] for entry in transcript] == [DESKTOP, FIRST]
            assert call("GET", history, token=other["accessToken"]) == []
        call("POST", "/api/auth/logout", body={"refreshToken": desktop["refreshToken"]})
        call("GET", history, 401, token=desktop["accessToken"])
        assert call("GET", history, token=second["accessToken"]) == transcript

    with running(root) as (restored, _):
        assert restored == node_id
        call("GET", history, 401, token=desktop["accessToken"])
        call("POST", "/api/auth/refresh", 401, {"refreshToken": desktop["refreshToken"]})
        refreshed = call("POST", "/api/auth/refresh", body={"refreshToken": second["refreshToken"]})
        assert refreshed["refreshToken"] != second["refreshToken"]
        assert call("GET", persona, token=refreshed["accessToken"])["name"] == profile["name"]
        assert call("GET", history, token=refreshed["accessToken"]) == transcript
        assert call("GET", history, token=other["accessToken"]) == []
        assert call("GET", persona, token=other["accessToken"])["name"] != profile["name"]
        print("Packaged Auth, Orchestra, Audit Portal, account isolation, restart, refresh and revocation passed.", flush=True)
        if browser:
            subprocess.run(["node", pathlib.Path(__file__).resolve().parents[2] / "frontend/visual/audit-reconnect.mjs"],
                           input=json.dumps(dict(account=accounts[0], messages=MESSAGES)), text=True, check=True, timeout=100)
            synchronized = call("GET", history, token=refreshed["accessToken"])
            assert synchronized[:2] == transcript
            assert [item["text"] for item in synchronized] == MESSAGES
            assert call("GET", history, token=other["accessToken"]) == []
            if desktop_ui:
                desktop_window(root, accounts)
            desktop_chat(refreshed["accessToken"], clear=True)
            assert call("GET", history, token=refreshed["accessToken"]) == []
            print("Assistant history synchronized in both directions using a deterministic model fixture.")
