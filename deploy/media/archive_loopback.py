"""One real, disposable MediaMTX AV broadcast, a private recording and a cut."""
import array
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from hls_local import HlsSession
from loopback_server import CheckFailed, Grant, check, sandbox, wait_for
from media_loopback import Control
from stream_archive import Archive, Denied, Rights, probe
from stream_capture import capture


def timing(path):
    def decode(options):
        return subprocess.run(
            ["/usr/bin/ffmpeg", "-nostdin", "-v", "error", "-xerror", "-threads", "1",
             "-protocol_whitelist", "file", "-i", str(path)] + options + ["pipe:1"],
            check=True, capture_output=True, timeout=10, env={}).stdout

    video = decode(["-an", "-vf", "scale=1:1,format=gray", "-f", "rawvideo"])
    audio = array.array("h", decode(["-vn", "-ac", "1", "-ar", "48000", "-f", "s16le"]))
    transitions = [i * 40 for i in range(1, len(video)) if video[i - 1] > 200 and video[i] < 40]
    ticks = [i // 48 for i in range(0, len(audio), 240) if max(audio[i:i + 240]) > 4000]
    check(len(transitions) >= 2 and ticks, "Missing AV calibration markers")
    drift = max(min(abs(tick - flash) for tick in ticks) for flash in transitions)
    check(drift <= 40, "Audio detached from picture")
    return {"frames": len(video), "markers": len(transitions), "max_delta_ms": drift}


def run(folder):
    rights = Rights("author", "live", True, True)
    events = []
    with Archive(folder, lambda *_: rights, account_bytes=8 << 20) as store:
        with sandbox() as (auth, api, hls, publish):
            control = Control(api, auth.grants["control"])
            reader = auth.grants["recorder"] = Grant("recorder", "read", "hls")
            with publish("sync", auth.grants["writer"]):
                wait_for(control.ready, "Source unavailable")
                try:
                    recording = capture(store, "author", "live", HlsSession(hls, reader),
                                        consent=True, keep_seconds=600, quota_bytes=4 << 20,
                                        notify=events.append, segment_count=4, allow_sharing=True)
                finally:
                    del auth.grants["recorder"]
                    control.close("recorder")
        check(events == [True, False], "Invalid recording notification")
        clip = store.clip("author", recording, start_ms=360, duration_ms=2200)
        source = folder / (recording + ".ts")
        target = folder / (clip + ".mp4")
        report = {"recording_ms": probe(source, "mpegts"), "clip_ms": probe(target, "mov"),
                  "recording": timing(source), "clip": timing(target)}
        check(report["clip_ms"] == 2200 and report["clip"]["frames"] == 55, "Inexact clip")
        token = store.share("author", clip, confirm=True, ttl_seconds=60)
        check(b"".join(store.read(clip, token=token)) == target.read_bytes(), "Cut unavailable")
        store.revoke("author", recording)
        try:
            next(store.read(clip, token=token))
            raise CheckFailed("Revoked clip is readable")
        except Denied:
            pass
        store.delete("author", recording)
        check(not store.library("author") and not target.exists() and not source.exists(), "Cascade failed")
        return {**report, "revoked": True, "deleted": True}


if __name__ == "__main__":
    try:
        with tempfile.TemporaryDirectory(prefix="mystic-archive-") as directory:
            print(json.dumps(run(Path(directory))))
    except CheckFailed as error:
        sys.exit(str(error))
    except Exception as error:
        sys.exit("Archive check failed (" + type(error).__name__ + ")")
