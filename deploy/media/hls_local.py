"""Private loopback-only HLS transport, with no redirects or playlist-supplied hosts."""

import re
from http.client import HTTPConnection

from loopback_server import HOST, check

MASTER = "/live/index.m3u8?cookieCheck=1"
MAX_BYTES = 4 * 1024 * 1024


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


def media_paths(playlist, suffix):
    lines = playlist.decode().splitlines()
    items = [line for line in lines if line and not line.startswith("#")]
    check(lines and lines[0] == "#EXTM3U" and items and all(
        re.fullmatch(r"[a-zA-Z0-9_-]+\." + suffix, name) for name in items
    ), "Unexpected HLS playlist or credentials in URI")
    return ["/live/" + item for item in items]


def media_path(playlist, suffix):
    return media_paths(playlist, suffix)[-1]


class HlsSession:
    def __init__(self, port, grant):
        self.port, self.grant = port, grant
        self.bytes = 0

    def open(self):
        status, master, cookie = request(self.port, MASTER, self.grant.headers())
        check(status == 200 and re.fullmatch(r"hlsSession=[a-f0-9-]{36}", cookie), "HLS login failed")
        self.headers = {"Cookie": "cookieCheck=1; " + cookie}
        self.playlist = media_path(master, "m3u8")
        self.bytes += len(master)

    def get(self, path):
        status, body, _ = request(self.port, path, self.headers)
        check(status == 200, "HLS media unavailable")
        self.bytes += len(body)
        return body
