"""Fast checks without MediaMTX, network access or multimedia dependencies."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from loopback_server import CheckFailed, Grant, HOST, VERSION, binary, profile
from media_loopback import media_path


class LoopbackTests(unittest.TestCase):
    def test_scoped_grant(self):
        grant = Grant("one", "read", "hls")
        request = dict(user="one", password=grant.password, action="read", ip=HOST,
                       protocol="hls", path="live", query="")
        self.assertTrue(grant.permits(request))
        self.assertFalse(grant.password in repr(grant))
        replacements = dict(user="two", password="wrong", action="publish", ip="192.0.2.1",
                            protocol="rtsp", path="other", query="x=1")
        for field, value in replacements.items():
            with self.subTest(field=field):
                self.assertFalse(grant.permits({**request, field: value}))
        self.assertFalse(Grant("one", "read", "hls").permits(request))
        self.assertFalse(Grant("one", "read", "hls", 0, grant.password).permits(request))

    def test_profile_is_local_only(self):
        config = profile(2000, 2001, 2002, 2003)
        self.assertEqual(config["authHTTPAddress"], "http://127.0.0.1:2000/authorize")
        self.assertEqual(config["authHTTPExclude"], [])
        for key in ("api", "rtsp", "hls"):
            self.assertTrue(config[key + "Address"].startswith("127.0.0.1:"))
        for key in ("rtmp", "srt", "webrtc", "moq", "metrics", "playback", "pprof"):
            self.assertFalse(config[key])
        self.assertEqual(config["rtspTransports"], ["tcp"])
        self.assertFalse(config["paths"]["live"]["record"])
        self.assertFalse(config["paths"]["live"]["overridePublisher"])

    def test_only_plain_sibling_media_urls(self):
        self.assertEqual(media_path(b"#EXTM3U\none.ts\ntwo.ts\n", "ts"), "/live/two.ts")
        for uri in (b"../x.ts", b"//example.org/x.ts", b"x.ts?key=value", b"x.ts#s",
                    b"file:///tmp/x.ts", b"data:x.ts", b"other.m3u8", b"%2fx.ts"):
            with self.subTest(uri=uri), self.assertRaises(CheckFailed):
                media_path(b"#EXTM3U\n" + uri + b"\ntwo.ts\n", "ts")

    def test_release_tracks_manual_server(self):
        compose = Path(__file__).with_name("compose.yaml").read_text()
        self.assertIn(f"image: bluenviron/mediamtx:{VERSION}@sha256:", compose)
        self.assertRegex(compose, r"@sha256:[a-f0-9]{64}\n")
        self.assertIn("media-config:/private:ro", compose)

    def test_bad_release_never_extracted(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            archive = folder / "invalid.tar.gz"
            archive.write_bytes(b"synthetic invalid archive")
            with patch.dict(os.environ, MEDIAMTX_ARCHIVE=str(archive)):
                with self.assertRaisesRegex(CheckFailed, "checksum"):
                    binary(folder)
            self.assertFalse((folder / "mediamtx").exists())


if __name__ == "__main__":
    unittest.main()
