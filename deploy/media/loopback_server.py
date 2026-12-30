"""Private MediaMTX and ephemeral test grants. Never use as a public auth service."""

import base64
import hashlib
import io
import json
import os
import platform
import secrets
import socket
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HOST = "127.0.0.1"
VERSION = "1.21.4"
SHA256 = "be0c05d9c8af8338116977e7f1c3fcb409fbf882075e5ab075cf8baad76a59d2"
RELEASE = f"https://github.com/bluenviron/mediamtx/releases/download/v{VERSION}/mediamtx_v{VERSION}_linux_amd64.tar.gz"
SOURCE = Path(__file__).resolve().with_name("synthetic_publisher.py")


class CheckFailed(Exception):
    """Fixed messages only, never URLs, response bodies, headers or credentials."""


def check(ok, message):
    if not ok:
        raise CheckFailed(message)


def wait_for(predicate, message):
    deadline = time.monotonic() + 6
    while not predicate():
        check(time.monotonic() < deadline, message)
        time.sleep(0.08)


def binary(folder):
    check(sys.platform == "linux" and platform.machine() == "x86_64", "Linux amd64 required")
    archive = folder / "release.tar.gz"
    if "MEDIAMTX_ARCHIVE" in os.environ:
        archive = Path(os.environ["MEDIAMTX_ARCHIVE"])
    else:
        result = subprocess.run(["curl", "-q", "--fail", "--silent", "--location", "--proto", "=https",
                                 "--proto-redir", "=https", "--max-time", "90", "--max-filesize", "67108864",
                                 "--output", str(archive), RELEASE])
        check(result.returncode == 0, "MediaMTX download failed")
    with archive.open("rb") as package:
        payload = package.read(64 * 1024 * 1024 + 1)
    check(hashlib.sha256(payload).hexdigest() == SHA256, "MediaMTX checksum mismatch")
    with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as bundle:
        target = folder / "mediamtx"
        target.write_bytes(bundle.extractfile("mediamtx").read())
    target.chmod(0o700)
    return target


@dataclass(frozen=True)
class Grant:
    user: str
    action: str
    protocol: str
    until: float = field(default_factory=lambda: time.time() + 90)
    password: str = field(default_factory=lambda: secrets.token_urlsafe(32), repr=False)

    def permits(self, request):
        expected = (HOST, self.action, self.protocol, "" if self.action == "api" else "live", "")
        actual = tuple(request.get(key) for key in ("ip", "action", "protocol", "path", "query"))
        password = request.get("password")
        return (actual == expected and self.until > time.time() and self.user == request.get("user")
                and isinstance(password, str) and password.isascii()
                and secrets.compare_digest(self.password, password))

    def headers(self):
        value = base64.b64encode(f"{self.user}:{self.password}".encode()).decode()
        return {"Authorization": f"Basic {value}"}


class Authorize(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        self.connection.settimeout(2)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if self.path != "/authorize" or not 0 < length <= 8192:
                return self.send_error(400)
            request = json.loads(self.rfile.read(length))
            if not isinstance(request, dict) or not isinstance(request.get("user"), str):
                return self.send_error(400)
        except (ValueError, RecursionError):
            return self.send_error(400)
        grant = self.server.grants.get(request.get("user"))
        if not grant or not grant.permits(request):
            if (grant and grant.action == "read" and request.get("action") == "publish"
                    and request.get("password") == grant.password):
                self.server.publish_denied.set()
            return self.send_error(403)
        self.send_response(200)
        self.end_headers()
        expiry = datetime.fromtimestamp(grant.until, timezone.utc).isoformat()
        self.wfile.write(json.dumps({"expireAt": expiry}).encode())


def profile(auth, api, rtsp, hls):
    return {
        "logLevel": "error", "authMethod": "http", "authHTTPExclude": [],
        "authHTTPAddress": f"http://{HOST}:{auth}/authorize",
        "api": True, "apiAddress": f"{HOST}:{api}", "apiAllowOrigins": [],
        "rtsp": True, "rtspAddress": f"{HOST}:{rtsp}", "rtspTransports": ["tcp"],
        "hls": True, "hlsAddress": f"{HOST}:{hls}", "hlsAllowOrigins": [],
        "hlsAlwaysRemux": True, "hlsVariant": "mpegts", "hlsSegmentCount": 3,
        "hlsSegmentDuration": "1s", "hlsSegmentMaxSize": "1M",
        "rtmp": False, "moq": False, "srt": False, "webrtc": False,
        "playback": False, "metrics": False, "pprof": False,
        # One internal HLS muxer plus two concurrent viewers.
        "paths": {"live": {"source": "publisher", "overridePublisher": False,
                           "record": False, "maxReaders": 3}},
    }


@contextmanager
def process(command, env, payload=None):
    with subprocess.Popen(command, env=env, cwd=env["HOME"], stdin=subprocess.PIPE,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as child:
        try:
            if payload is not None:
                child.stdin.write(json.dumps(payload).encode())
            child.stdin.close()
            yield child
        finally:
            child.terminate()
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                child.kill()


@contextmanager
def sandbox():
    with tempfile.TemporaryDirectory(prefix="mystic-media-") as directory, ExitStack() as stack:
        folder = Path(directory).resolve()
        directory = str(folder)
        env = {"HOME": directory, "TMPDIR": directory, "GOMAXPROCS": "2"}
        gst_env = {**env, **{k: os.environ[k] for k in ("GI_TYPELIB_PATH", "LD_LIBRARY_PATH",
                                                        "GST_PLUGIN_PATH") if k in os.environ}}
        source = [sys.executable, "-B", str(SOURCE)]
        result = subprocess.run(source + ["--check"], env=gst_env, capture_output=True, timeout=15)
        check(result.returncode == 0, "Install the GStreamer packages listed in deploy/media/README.md")
        executable = binary(folder)
        auth = stack.enter_context(HTTPServer((HOST, 0), Authorize))
        auth.grants = {g.user: g for g in (Grant("control", "api", ""), Grant("writer", "publish", "rtsp"),
                                          Grant("first", "read", "hls"), Grant("second", "read", "hls"))}
        auth.publish_denied = threading.Event()
        threading.Thread(target=auth.serve_forever, daemon=True).start()
        stack.callback(auth.shutdown)
        with ExitStack() as ports:
            sockets = [ports.enter_context(socket.socket()) for _ in range(3)]
            for sock in sockets:
                sock.bind((HOST, 0))
            api, rtsp, hls = [s.getsockname()[1] for s in sockets]
        config = folder / "mediamtx.yml"
        config.write_text(json.dumps(profile(auth.server_port, api, rtsp, hls)))
        server = stack.enter_context(process([executable, config], env))

        def started():
            check(server.poll() is None, "MediaMTX exited during startup")
            with socket.socket() as sock:
                return sock.connect_ex((HOST, api)) == 0

        def publish(pattern, grant):
            return process(source, gst_env, [rtsp, pattern, grant.user, grant.password])

        wait_for(started, "MediaMTX startup timed out")
        yield auth, api, hls, publish
