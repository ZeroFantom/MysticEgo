"""Forward OBS custom FFmpeg output via a private Linux socket to local RTSP/TCP."""
import getpass
import os
import socket
import struct
import sys
import tempfile
import warnings
from contextlib import contextmanager
from pathlib import Path

import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gst


@contextmanager
def input_socket():
    with tempfile.TemporaryDirectory(prefix="mystic-obs-") as directory:
        path = str(Path(directory).resolve() / "sender.sock")
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
            listener.bind(path)
            os.chmod(path, 0o600)
            listener.listen(1)
            listener.settimeout(180)
            yield listener, "unix://" + path


def relay(listener, password, port=8554):
    """Accept exactly one Unix peer of the same UID. Never put credentials in the URI."""
    Gst.init(None)
    Gst.debug_set_active(False)
    with listener.accept()[0] as peer:
        size = struct.calcsize("3i")
        _, uid, _ = struct.unpack("3i", peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, size))
        if uid != os.getuid() or not password:
            raise PermissionError()
        pipeline = Gst.parse_launch(
            "rtspclientsink name=sink protocols=tcp latency=0 "
            "fdsrc name=video_input ! tsdemux name=demux "
            "demux. ! queue ! video/x-h264 ! h264parse config-interval=-1 ! sink. "
            "demux. ! queue ! audio/mpeg,mpegversion=4 ! aacparse ! sink."
        )
        pipeline.get_by_name("video_input").set_property("fd", peer.fileno())
        sink = pipeline.get_by_name("sink")
        sink.set_property("location", f"rtsp://127.0.0.1:{port}/live")
        sink.set_property("user-id", "publisher")
        sink.set_property("user-pw", password)
        try:
            pipeline.set_state(Gst.State.PLAYING)
            bus = pipeline.get_bus()
            while True:
                event = bus.timed_pop_filtered(250 * Gst.MSECOND, Gst.MessageType.ERROR | Gst.MessageType.EOS)
                if event:
                    if event.type == Gst.MessageType.ERROR:
                        raise RuntimeError("RTSP relay stopped")
                    break
        finally:
            pipeline.set_state(Gst.State.NULL)


if __name__ == "__main__":
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            credential = getpass.getpass("MediaMTX publisher password: ")
        with input_socket() as (server, address):
            print("OBS · Custom FFmpeg output · MPEG-TS · H.264 + AAC", flush=True)
            print(address, flush=True)
            relay(server, credential)
    except KeyboardInterrupt:
        sys.exit(130)
    except Exception as error:
        sys.exit("Local publisher failed (" + type(error).__name__ + ")")
