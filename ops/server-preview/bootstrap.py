"""Private first-start ceremony for the disposable Ubuntu preview only."""
import contextlib
import json
import os
from pathlib import Path
import re
import secrets
import signal
import ssl
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

AUTH = "https://127.0.0.1:5443"
PANEL = "http://127.0.0.1:5500"
IDENTITY = "orchestra-identity.json"


def require(condition):
    if not condition:
        raise ValueError("Invalid private preview state")


def verify_state(state):
    require(state.is_absolute() and state.resolve() == state and os.getuid() != 0)
    require(not any(c in str(state) for c in ";\r\n"))
    for entry in (state, *state.rglob("*")):
        info = entry.lstat()
        require(info.st_uid == os.getuid() and not info.st_mode & 0o077)
        require(stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
    if any(state.iterdir()):
        for name in ("jwt.pem", "node-id", "auth/node.db", IDENTITY):
            require((state / name).is_file() and (state / name).stat().st_size > 0)
        require(str(uuid.UUID((state / "node-id").read_text().strip())) == (state / "node-id").read_text().strip())
        read_identity(state)


def read_identity(state):
    path = state / IDENTITY
    require(path.stat().st_size < 512 and stat.S_IMODE(path.stat().st_mode) == 0o600)
    value = json.loads(path.read_text())
    require(set(value) == {"identityId", "secret"})
    require(str(uuid.UUID(value["identityId"])) == value["identityId"])
    require(re.fullmatch("[0-9A-F]{64}", value["secret"]))
    return value


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def client(ca=None):
    handlers = [urllib.request.ProxyHandler({}), NoRedirect()]
    if ca:
        tls = ssl.create_default_context(cafile=str(ca))
        tls.verify_flags |= ssl.VERIFY_X509_STRICT
        handlers.append(urllib.request.HTTPSHandler(context=tls))
    opener = urllib.request.build_opener(*handlers)

    def call(path, body=None, token=None, method=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        request = urllib.request.Request((AUTH if ca else PANEL) + path, headers=headers,
                                         data=None if body is None else json.dumps(body).encode(), method=method)
        with opener.open(request, timeout=5) as response:
            return json.load(response)
    return call


def startup_timeout():
    raw = os.environ.get("MYSTICEGO_PREVIEW_TIMEOUT", "120")
    if not re.fullmatch(r"[1-9][0-9]{1,2}", raw) or not 15 <= int(raw) <= 600:
        raise ValueError("MYSTICEGO_PREVIEW_TIMEOUT must be 15..600 seconds")
    return int(raw)


def wait_for_start(probe, child=None, *, clock=time.monotonic, sleep=time.sleep):
    limit = startup_timeout()
    started = clock()
    while clock() - started < limit:
        if child is not None and child.poll() is not None:
            raise RuntimeError("Preview exited during startup")
        try:
            result = probe()
        except (OSError, RuntimeError):
            sleep(max(0, min(.25, limit - (clock() - started))))
            continue
        if child is not None and child.poll() is not None:
            raise RuntimeError("Preview exited during startup")
        return result
    raise TimeoutError(f"Preview not ready within {limit}s")


def ready(call, child=None):
    def probe():
        docs = call("/api/auth/audit/registration-documents")
        require(docs["terms"]["version"] == "synthetic-preview-v1")
    wait_for_start(probe, child)


def validate(call, credential):
    issued = call("/api/identities/token", credential)
    require(issued["identityId"] == credential["identityId"] and issued["kind"] == "orchestra")


def provision(call, token):
    issued = call("/api/identities/provision", {"kind": "orchestra", "name": "Preview Orchestra"}, token)
    credential = {k: issued[k] for k in ("identityId", "secret")}
    validate(call, credential)
    return credential


def save(state, credential):
    # Publish only a complete validated credential, never replace an existing one.
    temp = state / ".identity-new"
    with temp.open("x") as output:
        os.fchmod(output.fileno(), 0o600)
        json.dump(credential, output)
        output.flush()
        os.fsync(output.fileno())
    os.link(temp, state / IDENTITY)
    temp.unlink()


@contextlib.contextmanager
def private_auth(executable, account, env=None, cwd=None):
    env = dict(os.environ if env is None else env, Authorization__Bootstrap__Login=account["login"],
               Authorization__Bootstrap__Password=account["password"])
    child = subprocess.Popen([executable], env=env, cwd=cwd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        yield child
    finally:
        child.terminate()
        try:
            child.wait(timeout=10)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


def seed(state, executable, call):
    require(not (state / "auth/node.db").exists() and not (state / IDENTITY).exists())
    account = {"login": "lab-" + secrets.token_hex(10), "password": secrets.token_urlsafe(32) + "Aa1!"}
    with private_auth(executable, account) as child:
        ready(call, child)
        session = call("/api/auth/login", account)
        token = session["accessToken"]
        me = call("/api/auth/me", token=token)
        require(me["login"] == account["login"])
        credential = provision(call, token)
        result = call("/api/users/" + str(uuid.UUID(me["id"])) + "/active", {"isActive": False}, token, "PATCH")
        require(result.get("success"))
        call("/api/auth/logout", {"refreshToken": session["refreshToken"]})
        try:
            call("/api/auth/login", account)
        except urllib.error.HTTPError as error:
            require(error.code == 401)
        else:
            raise RuntimeError("Temporary login still active")
    save(state, credential)


def main(mode, directory, *args):
    state = Path(directory)
    if mode == "check":
        startup_timeout()
        verify_state(state)
    elif mode == "seed":
        seed(state, args[1], client(args[0]))
    elif mode == "orchestra":
        call = client(args[0])
        ready(call)
        credential = read_identity(state)
        validate(call, credential)
        os.environ.update(Node__IdentityId=credential["identityId"], Node__IdentitySecret=credential["secret"])
        os.execv(args[1], [args[1]])
    elif mode == "ready":
        call = client()
        ready(call)
        require(call("/health/live")["node"] == (state / "node-id").read_text().strip())
        print("Preview ready: Auth documents and Orchestra identity verified.", flush=True)
    else:
        raise ValueError()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    try:
        main(*sys.argv[1:])
    except Exception as error:
        # Never echo HTTP bodies, credentials, subprocess environment or tracebacks.
        print(f"Preview {sys.argv[1]} failed ({type(error).__name__}). Preserve old state and use a new private directory.", file=sys.stderr)
        sys.exit(1)
