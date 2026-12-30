"""Disposable, silent RTSP/TCP video source for the loopback check."""

import json
import sys

import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gst


def main():
    Gst.init(None)
    Gst.debug_set_active(False)
    if sys.argv[1:] == ["--check"]:
        required = ("videotestsrc", "x264enc", "h264parse", "rtspclientsink", "rtph264pay")
        return int(not all(Gst.ElementFactory.find(name) for name in required))

    # A private pipe keeps credentials out of argv, the URI and the pipeline text.
    port, pattern, user, password = json.load(sys.stdin)
    if pattern not in ("ball", "snow"):
        return 1
    source = Gst.parse_launch(
        f"videotestsrc is-live=true pattern={pattern} ! "
        "video/x-raw,format=I420,width=160,height=96,framerate=12/1 ! "
        "x264enc tune=zerolatency speed-preset=ultrafast bitrate=150 key-int-max=12 threads=1 ! "
        "h264parse ! rtspclientsink name=sink protocols=tcp latency=0"
    )
    sink = source.get_by_name("sink")
    sink.set_property("location", f"rtsp://127.0.0.1:{int(port)}/live")
    sink.set_property("user-id", user)
    sink.set_property("user-pw", password)
    try:
        source.set_state(Gst.State.PLAYING)
        result = source.get_bus().timed_pop_filtered(60 * Gst.SECOND, Gst.MessageType.ERROR | Gst.MessageType.EOS)
        if result and result.type == Gst.MessageType.ERROR:
            return 2
    finally:
        source.set_state(Gst.State.NULL)
    return 1  # Only the parent should stop the source.


if __name__ == "__main__":
    sys.exit(main())
