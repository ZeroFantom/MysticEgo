"""Exercise the assembled Linux package over loopback, with two disposable Audit accounts."""
import contextlib
import json
import os
import pathlib
import secrets
import ssl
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


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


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


def call(method, path, expected=200, body=None, token=None, *, parent=None, retry=True):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if parent:
        headers["X-Mystic-Parent"] = parent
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
                return call(method, path, expected, body, token, parent=parent, retry=False)
        if response.status != expected:
            raise RuntimeError(f"{method} {path}: expected {expected}, got {response.status}")
        if "application/json" in response.headers.get("Content-Type", ""):
            return json.load(response)
        return response.read()


def identity(root, action, body, token=None):
    # The device lifecycle API exists only on the private TLS origin of this package.
    ca, = (root / "data").glob("tls.*/ca.crt")
    context = ssl.create_default_context(cafile=str(ca))
    # Exercise the Python 3.13+ default even when CI uses an older interpreter.
    context.verify_flags |= ssl.VERIFY_X509_STRICT
    direct = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                         urllib.request.HTTPSHandler(context=context))
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request("https://127.0.0.1:5443/api/identities/" + action,
                                 data=json.dumps(body).encode(), headers=headers)
    with direct.open(req, timeout=15) as result:
        return json.load(result)


def exercise_personal_profiles(owner, other):
    # Both accounts use the same synthetic machine. No desktop service is launched.
    machine = secrets.token_hex(32)

    def home(token):
        profile = call("POST", "/api/v1/managed/home/connect", token=token, body={"machine": machine})
        credential, = profile["credentials"]
        assert credential["kind"] == "audit"
        return credential["identityId"]

    first, repeated, second = home(owner), home(owner), home(other)
    assert first == repeated and first != second
    return first, second


def exercise_sites(root, admin, owner, other, revoked_session):
    # Exercise normal approval, provisioning, device sign-in and parent checks.
    managed = "/api/v1/managed/"
    sites = managed + "organization/sites"
    application = call("POST", managed + "applications", token=owner,
                       body={"name": "Preview organization", "description": "Synthetic"})
    call("POST", managed + "applications/" + application["id"] + "/decision", token=admin, body={"approved": True})
    organization = call("POST", managed + "nodes", token=admin, body={
        "kind": "global", "name": "Preview Global", "mode": "native", "applicationId": application["id"],
        "publicUrl": "https://global.invalid"})
    gid = organization["id"]
    profile = call("GET", managed + "nodes/" + gid + "/profile", token=admin)
    parent = identity(root, "token", profile["credentials"][0])["accessToken"]
    call("GET", sites, 403, token=owner)
    call("GET", sites, 403, token=other, parent=parent)
    call("GET", sites, 401, token=revoked_session, parent=parent)
    first = call("GET", sites, token=owner, parent=parent)
    assert first["globalId"] == gid and first["canManageSites"] and first["sites"] == []
    check = call("POST", "/api/v1/stations/check-in", token=parent, body={
        "healthy": ["global"], "machine": secrets.token_hex(32)})
    assert check["enabled"]
    local = call("POST", managed + "nodes", token=owner, parent=parent, body={
        "kind": "local", "name": "Preview Local", "mode": "native", "parentId": gid,
        "publicUrl": "https://club.invalid"})
    view = call("GET", sites, token=owner, parent=parent)
    assert len(view["sites"]) == 1 and view["sites"][0]["id"] == local["id"]
    url = sites + "/" + local["id"] + "/stations"
    empty = call("GET", url, token=owner, parent=parent)
    assert empty["stations"] == []
    call("GET", url, 403, token=other, parent=parent)

    profile_url = managed + "nodes/" + local["id"] + "/profile"
    call("GET", profile_url, 404, token=owner)
    call("GET", profile_url, 404, token=other, parent=parent)
    site_profile = call("GET", profile_url, token=owner, parent=parent)
    assert site_profile["endpoints"]["globalId"] == gid
    local_token = identity(root, "token", site_profile["credentials"][0])["accessToken"]
    call("GET", sites, 403, token=owner, parent=local_token)
    check = call("POST", "/api/v1/stations/check-in", token=local_token, body={
        "healthy": ["local"], "machine": secrets.token_hex(32)})
    assert check["enabled"]
    invitation = call("POST", managed + "club/assignment", token=owner, parent=local_token)
    machine = secrets.token_hex(32)
    station = call("POST", managed + "club/enroll", token=local_token, body={
        "invitationId": invitation["invitationId"], "code": invitation["code"],
        "name": "Preview PC", "machine": machine})
    agent = identity(root, "token", station["credentials"][0])
    inventory = {"platform": "linux", "architecture": "x64", "logicalProcessors": 4, "serviceVersion": "1.2.3"}
    check = call("POST", "/api/v1/stations/check-in", token=agent["accessToken"], body={
        "healthy": ["agent"], "machine": machine, "inventory": inventory})
    assert check["enabled"]
    row, = call("GET", url, token=owner, parent=parent)["stations"]
    assert row["id"] == agent["identityId"] and row["reportState"] == "current" and row["inventory"] == inventory
    assert "machine" not in row and "credentials" not in row
    call("GET", url, 403, token=other, parent=parent)

    homes = exercise_personal_profiles(owner, other)
    view = call("GET", sites, token=owner, parent=parent)
    inventory_view = call("GET", url, token=owner, parent=parent)
    site, = view["sites"]
    assert site["id"] == local["id"] and site["registeredAgents"] == 1
    assert [item["id"] for item in inventory_view["stations"]] == [agent["identityId"]]
    exposed = json.dumps([view, inventory_view])
    assert all(home_id not in exposed for home_id in homes)
    print("Personal Audit profiles are stable per owner and excluded from the organization.", flush=True)

    revoked = identity(root, gid + "/revoke", {}, admin)
    assert revoked["revoked"]
    call("GET", profile_url, 401, token=owner, parent=parent)
    call("GET", sites, 403, token=owner, parent=parent)
    call("GET", url, 403, token=owner, parent=parent)
    print("Packaged Global, Local, Agent enrollment and inventory, owner isolation, account and device revocation passed.", flush=True)


@contextlib.contextmanager
def running(root, **settings):
    with (root / "service.log").open("ab") as log:
        server = subprocess.Popen([bundle / "run.sh", "https://preview.invalid", root / "data"],
                                  stdout=log, stderr=subprocess.STDOUT, env=dict(os.environ, **settings))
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
    bootstrap = {"login": "test-" + secrets.token_hex(5), "password": secrets.token_urlsafe(32) + "Aa1!"}
    with running(root, Authorization__Bootstrap__Login=bootstrap["login"],
                 Authorization__Bootstrap__Password=bootstrap["password"]) as (node_id, docs):
        assert b"<html" in call("GET", "/audit-portal/assistant").lower()
        assert b"synthetic" in call("GET", "/preview-privacy.txt").lower()
        admin = call("POST", "/api/auth/login", body=bootstrap)["accessToken"]
        center = identity(root, "provision", {"kind": "orchestra", "name": "Preview Orchestra"}, admin)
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
        # Normal personal accounts can inspect their own balance without team privileges.
        cloud = "/api/v1/audit/cloud"
        for session in (desktop, other):
            balance = call("GET", cloud, token=session["accessToken"])
            assert not balance["enabled"] and not balance["bound"] and balance["remaining"] == 0
        call("POST", cloud + "/bind", 503, token=other["accessToken"], body={})
        call("GET", cloud, 403, token=desktop["accessToken"], parent=other["accessToken"])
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
        call("GET", cloud, 401, token=desktop["accessToken"])
        assert call("GET", history, token=second["accessToken"]) == transcript

    with running(root, Authorization__Bootstrap__Login=bootstrap["login"],
                 Node__IdentityId=center["identityId"], Node__IdentitySecret=center["secret"]) as (restored, _):
        assert restored == node_id
        call("GET", history, 401, token=desktop["accessToken"])
        call("GET", cloud, 401, token=desktop["accessToken"])
        call("POST", "/api/auth/refresh", 401, {"refreshToken": desktop["refreshToken"]})
        refreshed = call("POST", "/api/auth/refresh", body={"refreshToken": second["refreshToken"]})
        assert refreshed["refreshToken"] != second["refreshToken"]
        assert call("GET", persona, token=refreshed["accessToken"])["name"] == profile["name"]
        assert call("GET", history, token=refreshed["accessToken"]) == transcript
        assert call("GET", history, token=other["accessToken"]) == []
        assert call("GET", persona, token=other["accessToken"])["name"] != profile["name"]
        exercise_sites(root, admin, refreshed["accessToken"], other["accessToken"], desktop["accessToken"])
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
