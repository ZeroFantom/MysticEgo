"""Verify two independent HLS viewers on a real, local MediaMTX stream."""

import json
import re
import signal
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from uuid import UUID

from loopback_server import CheckFailed, Grant, HOST, check, sandbox, wait_for

MASTER = "/live/index.m3u8?cookieCheck=1"
PATH_API = "/v3/paths/get/live"
SESSIONS = "/v3/hls/sessions/"
MAX_BYTES = 1024 * 1024


def request(port, path, headers=None, method="GET"):
    # Always direct to loopback. No redirects, proxies, or host supplied by a playlist.
    conn = HTTPConnection(HOST, port, timeout=8)
    try:
        if path == MASTER:
            headers = {**(headers or {}), "Cookie": "cookieCheck=1"}
        conn.request(method, path, headers=headers or {})
        response = conn.getresponse()
        data = response.read(MAX_BYTES + 1)
        check(len(data) <= MAX_BYTES, "Response too large")
        return response.status, data, response.getheader("Set-Cookie", "").split(";")[0]
    finally:
        conn.close()


class Control:
    def __init__(self, port, grant):
        self.port = port
        self.grant = grant

    def call(self, path, method="GET"):
        status, data, _ = request(self.port, path, self.grant.headers(), method)
        check(status == 200, "MediaMTX control operation failed")
        return json.loads(data) if data else None

    def ready(self):
        return self.call(PATH_API)["online"]

    def stop_publisher(self):
        source = self.call(PATH_API)["source"]
        check(source["type"] == "rtspSession", "Unexpected publisher")
        self.call("/v3/rtsp/sessions/kick/" + str(UUID(source["id"])), "POST")
        wait_for(lambda: not self.ready(), "Publisher still online")

    def sessions(self):
        return self.call(SESSIONS + "list")["items"]

    def close(self, *users):
        # A stopped publisher can leave buffered media accessible to existing sessions.
        for item in self.sessions():
            if item["user"] in users:
                self.call(SESSIONS + "kick/" + str(UUID(item["id"])), "POST")
        wait_for(lambda: not any(s["user"] in users for s in self.sessions()), "HLS session still open")


def media_path(playlist, suffix):
    lines = playlist.decode().splitlines()
    items = [line for line in lines if line and not line.startswith("#")]
    check(lines and lines[0] == "#EXTM3U" and items and all(
        re.fullmatch(r"[a-zA-Z0-9_-]+\." + suffix, name) for name in items
    ), "Unexpected HLS playlist or credentials in URI")
    return "/live/" + items[-1]


def decode(segment):
    result = subprocess.run(
        ["/usr/bin/ffmpeg", "-v", "error", "-xerror", "-nostdin", "-threads", "1", "-protocol_whitelist",
         "pipe", "-f", "mpegts", "-i", "pipe:0", "-frames:v", "6", "-an", "-threads", "1",
         "-f", "framemd5", "pipe:1"],
        input=segment, capture_output=True, timeout=6, env={},
    )
    frames = [row.rsplit(b",", 1)[-1] for row in result.stdout.splitlines() if row.startswith(b"0,")]
    check(result.returncode == 0 and len(frames) == 6 and len(set(frames)) >= 3, "Missing motion")
    return frames


class Viewer:
    def __init__(self, port, grant):
        self.port, self.grant = port, grant
        self.bytes = self.frames = 0

    def open(self):
        status, master, cookie = request(self.port, MASTER, self.grant.headers())
        check(status == 200 and re.fullmatch(r"hlsSession=[a-f0-9-]{36}", cookie), "HLS login failed")
        self.headers = {"Cookie": "cookieCheck=1; " + cookie}
        self.playlist = media_path(master, "m3u8")
        self.bytes += len(master)
        return self.watch()

    def get(self, path):
        status, body, _ = request(self.port, path, self.headers)
        check(status == 200, "HLS media unavailable")
        self.bytes += len(body)
        return body

    def watch(self):
        self.segment = media_path(self.get(self.playlist), "ts")
        frames = decode(self.get(self.segment))
        self.frames += len(frames)
        return frames

    def disconnected(self):
        for path in (self.playlist, self.segment):
            check(request(self.port, path, self.headers)[0] == 401, "Old cookie still works")


def play_pair(control, viewers):
    wait_for(control.ready, "Publisher did not start")
    with ThreadPoolExecutor(max_workers=2) as clients:
        frames = list(clients.map(Viewer.open, viewers))
    check(viewers[0].headers != viewers[1].headers, "Shared viewer session")
    sessions = control.sessions()
    check(sorted(s["user"] for s in sessions) == ["first", "second"], "Two HLS sessions required")
    return frames


def check_stream(auth, api, hls, publish):
    grants = auth.grants
    control = Control(api, grants["control"])
    writer = grants["writer"]
    first, second = viewers = [Viewer(hls, grants[user]) for user in ("first", "second")]
    for headers in ({}, writer.headers(), first.grant.headers()):
        check(request(api, PATH_API, headers)[0] == 401, "Control API accessible")
    with publish("ball", first.grant) as denied:
        check(denied.wait(timeout=8) == 2 and auth.publish_denied.is_set() and not control.ready(),
              "Viewer publish denial missing")

    start = time.monotonic()
    with publish("ball", writer) as source:
        before = play_pair(control, viewers)
        startup = time.monotonic() - start
        for headers in ({}, writer.headers()):
            check(request(hls, MASTER, headers)[0] == 401, "Unexpected access to active stream")
        check(request(hls, first.segment)[0] == 401, "Anonymous access to segment")
        interrupted = time.monotonic()
        source.kill()
    wait_for(lambda: not control.ready(), "Publisher loss not detected")
    control.close("first", "second")
    for viewer in viewers:
        viewer.disconnected()
    check(request(hls, MASTER, first.grant.headers())[0] == 404, "Stream still advertised")

    with publish("snow", writer):
        after = play_pair(control, viewers)
        recovery = time.monotonic() - interrupted
        check(all(a != b for a, b in zip(before, after)), "Stale media after reconnect")
        # Reject re-entry first, then terminate the active session immediately.
        del grants["second"]
        control.close("second")
        second.disconnected()
        check(request(hls, MASTER, second.grant.headers())[0] == 401, "Revoked grant accepted")
        first.watch()
        # Grant a short lease and let MediaMTX itself expire the live session.
        grants["second"] = second.grant = Grant("second", "read", "hls", time.time() + 2.5)
        second.open()
        wait_for(lambda: not any(s["user"] == "second" for s in control.sessions()), "Lease did not expire")
        check(time.time() >= second.grant.until, "Premature expiry")
        second.disconnected()
        check(request(hls, MASTER, second.grant.headers())[0] == 401, "Expired grant accepted")
        check(first.watch() != after[0], "Remaining viewer stalled")
        del grants["writer"]
        control.stop_publisher()
        control.close("first")
        first.disconnected()

    check(not control.sessions() and request(hls, MASTER, first.grant.headers())[0] == 404, "Stream still live")
    del grants["first"]
    check(request(hls, MASTER, first.grant.headers())[0] == 401, "Read access still granted")
    return {"startup_ms": round(startup * 1000), "recovery_ms": round(recovery * 1000),
            "viewers": [{"frames": v.frames, "hls_body_bytes": v.bytes} for v in viewers],
            "denials": "ok", "revocation": "ok", "expiry": "ok", "ended": True}


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    try:
        with sandbox() as service:
            report = check_stream(*service)
        print(json.dumps(report))
    except KeyboardInterrupt:
        sys.exit(130)
    except CheckFailed as error:
        sys.exit(str(error))
    except Exception as error:
        sys.exit("Loopback check failed (" + type(error).__name__ + ")")
