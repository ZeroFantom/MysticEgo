"""Disposable RTSP/TCP video or AV synchronization source for the loopback check."""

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
    if pattern not in ("ball", "snow", "sync"):
        return 1
    if pattern == "sync":
        # A white-to-black transition and a short calibration tick once per second.
        description = (
            "rtspclientsink name=sink protocols=tcp latency=0 "
            "videotestsrc name=flash is-live=true pattern=solid-color foreground-color=0xff000000 ! "
            "video/x-raw,format=I420,width=320,height=180,framerate=25/1 ! "
            "x264enc tune=zerolatency speed-preset=ultrafast "
            "bitrate=250 key-int-max=25 threads=1 ! h264parse ! queue ! sink. "
            "audiotestsrc is-live=true wave=ticks tick-interval=1000000000 sine-periods-per-tick=24 "
            "freq=1000 samplesperbuffer=1024 ! audio/x-raw,rate=48000,channels=1,format=S16LE ! "
            "voaacenc ! aacparse ! queue ! sink."
        )
    else:
        description = (
            f"videotestsrc is-live=true pattern={pattern} ! "
            "video/x-raw,format=I420,width=160,height=96,framerate=12/1 ! "
            "x264enc tune=zerolatency speed-preset=ultrafast bitrate=150 key-int-max=12 threads=1 ! "
            "h264parse ! rtspclientsink name=sink protocols=tcp latency=0"
        )
    source = Gst.parse_launch(description)
    if pattern == "sync":
        flash = source.get_by_name("flash")

        def paint_next_frame(pad, info):
            frame = (info.get_buffer().offset + 1) % 25
            if frame in (0, 12):
                flash.set_property("foreground-color", 0xff000000 if frame == 0 else 0xffffffff)
            return Gst.PadProbeReturn.OK

        flash.get_static_pad("src").add_probe(Gst.PadProbeType.BUFFER, paint_next_frame)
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
