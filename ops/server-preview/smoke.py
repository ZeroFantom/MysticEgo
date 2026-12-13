"""Exercise the assembled Linux package over loopback, with two disposable Audit accounts."""
import json
import pathlib
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

bundle = pathlib.Path(sys.argv[1]).resolve()
base = "http://127.0.0.1:5500"
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def call(method, path, expected=200, body=None, token=None):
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
        if response.status != expected:
            raise RuntimeError(f"{method} {path}: expected {expected}, got {response.status}")
        if "application/json" in response.headers.get("Content-Type", ""):
            return json.load(response)
        return response.read()


with tempfile.TemporaryDirectory(prefix="mysticego-preview-smoke-") as tmp:
    root = pathlib.Path(tmp)
    with (root / "service.log").open("wb") as log:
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
            assert b"<html" in call("GET", "/audit-portal/assistant").lower()
            assert b"synthetic" in call("GET", "/preview-privacy.txt").lower()
            credentials = []
            for _ in range(2):
                account = {"login": "test-" + secrets.token_hex(5), "password": secrets.token_urlsafe(32) + "Aa1!"}
                call("POST", "/api/auth/audit/register", 201, account | {
                    "nickname": "Preview fixture", "termsVersion": docs["terms"]["version"],
                    "privacyVersion": docs["privacy"]["version"], "licenseVersion": docs["license"]["version"],
                    "permissionPolicyVersion": docs["permissionPolicyVersion"], "enabledScopes": []})
                credentials.append(call("POST", "/api/auth/login", body=account))
            path = "/api/v1/assistant/workbench/history"
            for account in credentials:
                assert call("GET", path, token=account["accessToken"]) == []
            call("POST", "/api/auth/logout", body={"refreshToken": credentials[0]["refreshToken"]})
            call("GET", path, 401, token=credentials[0]["accessToken"])
            assert call("GET", path, token=credentials[1]["accessToken"]) == []
            print("Packaged Auth, Orchestra, Audit Portal, separate logins and revocation passed.")
        finally:
            server.terminate()
            server.wait(timeout=30)
