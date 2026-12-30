"""Exercise the assembled Linux package over loopback, with disposable Audit accounts."""
import bootstrap as lab
import uuid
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
        if path == "/api/identities/token" and expected in (200, 401):
            assert "no-store" in response.headers.get("Cache-Control", "")
            assert not response.headers.get("Set-Cookie")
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
    # Provisioning, revocation and non-Audit device access stay on private Auth.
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


def prepare_message_notices(owner, first, second, revoked):
    # Prove the link on the packaged API before testing browser delivery.
    api = "/api/v1/collective/"
    feed = api + "notifications"
    call("GET", feed, 401, token=revoked)
    recipient = call("GET", api + "me", token=owner)["game"]["id"]
    for contact in (first, second):
        invite = call("POST", api + "contacts", token=contact, body={"id": recipient})
        call("POST", api + "contacts/" + invite["id"] + "/accept", token=owner)
    sent = call("POST", api + "messages/" + recipient, token=first, body={"text": "first contact fixture"})
    rows = call("GET", feed, token=owner)
    row, = [item for item in rows if item.get("messageId") == sent["id"]]
    assert row["senderId"] == sent["sender"] and row["recipient"] == recipient and not row["read"]
    assert all(item["id"] != row["id"] for item in call("GET", feed, token=second))
    call("POST", feed + "/" + row["id"] + "/read", 404, token=second)
    print("Packaged message feed, contact identity, revoked session and foreign read refusal passed.", flush=True)
    # Only the test driver (never the portal) receives the second account's credential.
    return dict(recipient=recipient, accessToken=second)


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
def running(root, *, station_exchange=False):
    with (root / "service.log").open("ab") as log:
        server = subprocess.Popen([bundle / "run.sh", "https://preview.invalid", root / "data"],
                                  stdout=log, stderr=subprocess.STDOUT,
                                  env=dict(os.environ, MYSTICEGO_PREVIEW_AUDIT_STATIONS="1" if station_exchange else "0"))
        try:
            def probe():
                live = call("GET", "/health/live", retry=False)
                assert live["node"] == (root / "data/node-id").read_text().strip()
                docs = call("GET", "/api/auth/audit/registration-documents", retry=False)
                return live["node"], docs
            yield lab.wait_for_start(probe, server)
        finally:
            server.terminate()
            server.wait(timeout=30)


def test_manual_launch(root):
    # No special CLI flags or service credentials. This exercises the README path.
    machine = {"machine": secrets.token_hex(32)}
    with running(root) as (node, docs):
        account = {"login": "test-" + secrets.token_hex(5), "password": secrets.token_urlsafe(32) + "Aa1!"}
        call("POST", "/api/auth/audit/register", 201, account | {
            "nickname": "Preview fixture", "termsVersion": docs["terms"]["version"],
            "privacyVersion": docs["privacy"]["version"], "licenseVersion": docs["license"]["version"],
            "permissionPolicyVersion": docs["permissionPolicyVersion"], "enabledScopes": []})
        session = call("POST", "/api/auth/login", body=account)
        # These controllers used to write beside the binaries. Check the actual
        # state paths so the regression is caught even with a writable CI bundle.
        storage = root / "data" / "orchestra"
        token = session["accessToken"]
        player = call("GET", "/api/v1/collective/me", token=token)["game"]["id"]
        quests = call("GET", "/api/v1/collective/shard/quests", token=token)
        avatar = call("GET", "/api/v1/avatars/account/profile", token=token)
        assert isinstance(quests, list) and quests and avatar["assets"] == []
        soul, = (storage / "souls").glob("*.json")
        before_restart = soul.read_bytes()
        assert (storage / "avatar-data").is_dir()
        assert (storage / "world-ai-data").is_dir()
        profile = call("POST", "/api/v1/managed/home/connect", token=session["accessToken"], body=machine)
        home, = profile["credentials"]
        assert home["kind"] == "audit"
        # Disabled by default. The SPA fallback does not handle this POST.
        call("POST", "/api/identities/token", 405, {"identityId": home["identityId"], "secret": ""})
    state = root / "data"
    path = state / "orchestra-identity.json"
    assert path.stat().st_mode & 0o777 == 0o600
    before = path.read_bytes()
    with running(root, station_exchange=True) as (restored, _):
        assert node == restored and path.read_bytes() == before
        refreshed = call("POST", "/api/auth/refresh", body={"refreshToken": session["refreshToken"]})
        profile = call("POST", "/api/v1/managed/home/connect", token=refreshed["accessToken"], body=machine)
        assert profile["credentials"][0]["identityId"] == home["identityId"]
        assert call("GET", "/api/v1/collective/me", token=refreshed["accessToken"])["game"]["id"] == player
        assert soul.read_bytes() == before_restart
        # Follow the public URLs advertised to LabHost. Only the test transport
        # substitutes the package's loopback listener for its external TLS origin.
        assert profile["endpoints"]["authUrl"] == profile["endpoints"]["orchestraUrl"] == "https://preview.invalid"
        exchange = "/api/identities/token"
        proof = {"identityId": home["identityId"], "secret": home["secret"]}
        device = call("POST", exchange, body=proof)
        assert device["identityId"] == home["identityId"] and device["kind"] == "audit"
        configuration = call("GET", "/api/v1/managed/configuration", token=device["accessToken"])
        assert configuration["credentials"][0]["identityId"] == home["identityId"]
        decision = call("POST", "/api/v1/stations/check-in", body=machine | {"healthy": []}, token=device["accessToken"])
        assert decision["enabled"]
        call("POST", exchange, 401, proof | {"secret": "invalid"})
        call("POST", exchange, 401, {"identityId": str(uuid.UUID(int=0)), "secret": ""})
        call("POST", exchange, 401, json.loads(before))
        call("POST", exchange, 400, proof | {"url": "https://refused.invalid"})
        call("POST", exchange, 400, proof, token=refreshed["accessToken"])
        call("POST", exchange + "?extra=true", 400, proof)
        call("POST", exchange, 413, proof | {"secret": "x" * 4097})
        call("POST", "/api/identities/provision", 405, {})
        print("Audit station exchange through Orchestra, configuration, first check-in and wrong-role refusal passed.", flush=True)
    def reject():
        with subprocess.Popen([bundle / "run.sh", "https://preview.invalid", state],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as rejected:
            try:
                assert rejected.wait(timeout=lab.startup_timeout()) != 0
            finally:
                if rejected.poll() is None:
                    rejected.terminate()
                    rejected.wait(timeout=30)
    # Damage only this disposable state. Rejection must not delete its database.
    archive = root / "saved"
    path.rename(archive)
    reject()
    path.symlink_to(archive)
    reject()
    path.unlink()
    path.write_text("{}")
    reject()
    forged = json.loads(before)
    forged["secret"] = "0" * 64
    path.write_text(json.dumps(forged))
    reject()
    path.write_bytes(before)
    path.chmod(0o644)
    reject()
    assert (state / "auth/node.db").stat().st_size and archive.read_bytes() == before
    print("Manual startup, home profile, restart and invalid-state rejection passed.", flush=True)


def exercise_orchestra_memory(admin, personal):
    access = "/api/v1/managed/panel-assistant/access"
    memory = "/api/v1/world-ai/memory"
    assert call("GET", access, token=personal) == {"developer": False, "owner": False}
    call("GET", memory, 403, token=personal)
    call("POST", memory, 403, {"kind": "world", "content": "Forbidden"}, personal)
    call("POST", "/api/v1/managed/panel-assistant", 403, {"text": "Forbidden"}, personal)
    assert call("GET", access, token=admin) == {"developer": True, "owner": True}
    record = call("POST", memory, body={"kind": "world", "content": "Synthetic world"}, token=admin)
    assert record in call("GET", memory, token=admin)
    print("Orchestra owner, personal Audit and developer assistant boundaries passed.", flush=True)


def hierarchy_fixture(root):
    # The organization tests need a real approver. Seed an independent, throwaway
    # Auth database before running those tests. This harness is never packaged.
    state = root / "data"
    auth = state / "auth"
    auth.mkdir(parents=True)
    (state / "node-id").write_text(str(uuid.uuid4()))
    key = state / "jwt.pem"
    pub, cert = root / "public.pem", root / "fixture.crt"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:3072", "-nodes", "-days", "1",
                    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
                    "-keyout", key, "-out", cert], check=True, stderr=subprocess.DEVNULL)
    subprocess.run(["openssl", "pkey", "-in", key, "-pubout", "-out", pub], check=True)
    account = {"login": "developer", "password": secrets.token_urlsafe(32) + "Aa1!"}
    options = dict(HOME=str(auth), DOTNET_ROOT=os.environ.get("DOTNET_ROOT", ""),
                   ASPNETCORE_CONTENTROOT=str(bundle / "auth"), Urls__Http=lab.AUTH,
                   Kestrel__Certificates__Default__Path=str(cert), Kestrel__Certificates__Default__KeyPath=str(key),
                   Authorization__Jwt__PrivateKeyPath=str(key), Authorization__Jwt__PublicKeyPath=str(pub),
                   Authorization__Jwt__EnableKeyRing="true", Authorization__EnableLiveDeviceValidation="true",
                   Authorization__ConnectionString="Data Source=" + str(auth / "node.db"),
                   AuditRegistration__Terms__Version="synthetic-preview-v1", AuditRegistration__Privacy__Version="synthetic-preview-v1",
                   AuditRegistration__Terms__Url="https://preview.invalid/preview-terms.txt",
                   AuditRegistration__Privacy__Url="https://preview.invalid/preview-privacy.txt")
    with lab.private_auth(bundle / "auth/Api.Auth", account, env=options, cwd=auth) as child:
        private = lab.client(cert)
        lab.ready(private, child)
        token = private("/api/auth/login", account)["accessToken"]
        lab.save(state, lab.provision(private, token))
    return token


os.umask(0o077)
with tempfile.TemporaryDirectory(prefix="mysticego-private-start-") as tmp:
    test_manual_launch(pathlib.Path(tmp))

desktop_ui = "--desktop" in sys.argv[2:]
browser = desktop_ui or "--browser" in sys.argv[2:]
with tempfile.TemporaryDirectory(prefix="mysticego-preview-smoke-") as tmp, (
    model_fixture() if browser else contextlib.nullcontext()
):
    root = pathlib.Path(tmp)
    history = "/api/v1/assistant/workbench/history"
    persona = "/api/v1/assistant/persona"
    admin = hierarchy_fixture(root)
    with running(root) as (node_id, docs):
        assert b"<html" in call("GET", "/audit-portal/assistant").lower()
        assert b"synthetic" in call("GET", "/preview-privacy.txt").lower()
        # This is public package data, never a user's account or device asset.
        model = call("GET", "/bundled/mysticego.vrm")
        assert model == (bundle / "orchestra/wwwroot/bundled/mysticego.vrm").read_bytes()
        assert model[:8] == b"glTF\x02\0\0\0" and int.from_bytes(model[8:12], "little") == len(model)
        assert model[16:20] == b"JSON"
        gltf = json.loads(model[20:20 + int.from_bytes(model[12:16], "little")])
        avatar = gltf["extensions"]["VRMC_vrm"]
        assert avatar["specVersion"] == "1.0" and avatar["meta"]["name"] == "MysticEgo Scout"
        assert not any("uri" in entry for key in ("buffers", "images") for entry in gltf.get(key, []))
        print("Packaged Scout VRM 1.0 is served without external assets.", flush=True)
        accounts, credentials = [], []
        for _ in range(3 if browser else 2):
            account = {"login": "test-" + secrets.token_hex(5), "password": secrets.token_urlsafe(32) + "Aa1!"}
            call("POST", "/api/auth/audit/register", 201, account | {
                "nickname": "Preview fixture", "termsVersion": docs["terms"]["version"],
                "privacyVersion": docs["privacy"]["version"], "licenseVersion": docs["license"]["version"],
                "permissionPolicyVersion": docs["permissionPolicyVersion"], "enabledScopes": []})
            accounts.append(account)
            credentials.append(call("POST", "/api/auth/login", body=account))

        desktop, other = credentials[:2]
        exercise_orchestra_memory(admin, desktop["accessToken"])
        # These seven world-ai and panel-assistant calls share the same
        # eight-per-second loopback bucket as the next seven history/cloud
        # requests, including denied requests. Allow one refill before them.
        time.sleep(1.25)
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
        # Authenticated history and cloud checks above consume seven of the
        # eight shared /assistant and /audit/cloud requests per second from
        # loopback. Start the next group in a new interval. Never replay a
        # registration, package operation or chat message on HTTP 429.
        time.sleep(1.05)
        # Persist an identifiable setting even when this host has no LM.
        profile = call("GET", persona, token=desktop["accessToken"])
        profile["name"] = "Preview-" + secrets.token_hex(4)
        call("PUT", persona, body=profile, token=desktop["accessToken"])
        assert call("GET", persona, token=second["accessToken"])["name"] == profile["name"]
        assert call("GET", persona, token=other["accessToken"])["name"] != profile["name"]
        transcript = []
        if browser:
            time.sleep(1.05)  # Desktop makes another three requests from the same IP.
            desktop_chat(desktop["accessToken"])
            transcript = call("GET", history, token=desktop["accessToken"])
            assert [entry["text"] for entry in transcript] == [DESKTOP, FIRST]
            assert call("GET", history, token=other["accessToken"]) == []
        call("POST", "/api/auth/logout", body={"refreshToken": desktop["refreshToken"]})
        call("GET", history, 401, token=desktop["accessToken"])
        call("GET", cloud, 401, token=desktop["accessToken"])
        assert call("GET", history, token=second["accessToken"]) == transcript

    with running(root) as (restored, _):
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
        notices = prepare_message_notices(
            refreshed["accessToken"], other["accessToken"], credentials[2]["accessToken"],
            desktop["accessToken"]) if browser else None
        print("Packaged Auth, Orchestra, Audit Portal, account isolation, restart, refresh and revocation passed.", flush=True)

    if browser:
        # Keep browser polling and device enrollment in separate test runs. They
        # share the loopback Auth validation quota. Preserve the DB and require
        # the same node, session and transcript to survive this restart.
        with running(root) as (restored, _):
            assert restored == node_id
            subprocess.run(["node", pathlib.Path(__file__).resolve().parents[2] / "frontend/visual/audit-reconnect.mjs"],
                           input=json.dumps(dict(account=accounts[0], messages=MESSAGES, notices=notices)), text=True, check=True, timeout=140)
            synchronized = call("GET", history, token=refreshed["accessToken"])
            assert synchronized[:2] == transcript
            assert [item["text"] for item in synchronized] == MESSAGES
            assert call("GET", history, token=other["accessToken"]) == []
            if desktop_ui:
                desktop_window(root, accounts[:2])
            desktop_chat(refreshed["accessToken"], clear=True)
            assert call("GET", history, token=refreshed["accessToken"]) == []
            print("Assistant history synchronized in both directions using a deterministic model fixture.")
