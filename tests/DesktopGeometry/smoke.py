"""Called by smoke.sh using a dedicated Xvfb, D-Bus session and GTK fixture."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

reader = Path(__file__).resolve().parents[2] / "desktop/native/linux_geometry.py"


def window_fixture():
    import gi
    gi.require_version("Gtk", "3.0")
    from gi.repository import GLib, Gtk

    window = Gtk.Window(title="private-fixture-title")
    window.set_default_size(380, 250)
    window.move(130, 110)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    window.add(box)
    box.pack_start(Gtk.Button(label="private-fixture-label"), False, False, 0)
    entry = Gtk.Entry()
    entry.set_visibility(False)
    entry.set_text("private-fixture-value")
    box.pack_start(entry, False, False, 0)
    hidden = Gtk.Button(label="private-hidden-button")
    hidden.set_no_show_all(True)
    box.pack_start(hidden, False, False, 0)
    window.show_all()
    window.present()
    # The guard accepts only this calling process's own X11 window.
    gi.require_version("GdkX11", "3.0")
    from gi.repository import GdkX11
    xid = str(GdkX11.X11Window.get_xid(window.get_window()))
    guard = [sys.executable, "-I", str(reader.with_name("figure_focus.py"))]
    def hints():
        return subprocess.check_output(["xprop","-id",xid,"WM_HINTS"], env=dict(os.environ,LC_ALL="C"))
    before = hints()
    previous = subprocess.check_output([*guard,xid,"enter"], text=True).strip()
    assert b"input focus: False" in hints()
    subprocess.run([*guard,xid,previous], check=True)
    assert hints() == before
    root = str(GdkX11.X11Window.get_xid(window.get_screen().get_root_window()))
    assert subprocess.run([*guard,root,"enter"]).returncode != 0

    def command(_stream, _condition):
        if sys.stdin.readline().strip() == "move":
            window.move(290, 240)
            return True
        Gtk.main_quit()
        return False

    GLib.io_add_watch(sys.stdin, GLib.IO_IN, command)
    Gtk.main()


def capture(args, env):
    run = subprocess.run([sys.executable, "-I", str(reader), *args], env=env, capture_output=True, check=True, timeout=4)
    assert "private-" not in (run.stdout + run.stderr).decode()
    return json.loads(run.stdout)


def locate(env, left, top):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        data = capture(["--snapshot"], env)
        if data["status"] == "ok":
            assert set(data) == {"status", "reason", "windows", "elements"}
            assert len(data["windows"]) == 1
            frame, = data["windows"]
            assert set(frame) == {"x", "y", "width", "height"}
            if abs(frame["x"] - left) <= 5 and abs(frame["y"] - top) <= 5:
                assert len(data["elements"]) == 1
                button, = data["elements"]
                assert set(button) == {"x", "y", "width", "height", "role"} and button["role"] == "button"
                assert frame["x"] <= button["x"] < frame["x"] + frame["width"]
                assert frame["y"] <= button["y"] < frame["y"] + frame["height"]
                assert button["width"] > 0 and button["height"] > 0
                return frame, button
        time.sleep(.1)
    raise AssertionError("Active fixture and visible button geometry unavailable")


def test():
    env = dict(os.environ, XDG_CURRENT_DESKTOP="KDE", XDG_SESSION_TYPE="x11", GDK_BACKEND="x11", NO_AT_BRIDGE="0")
    assert capture([], env)["reason"] == "inactive"
    assert capture(["--snapshot"], dict(env, XDG_SESSION_TYPE="wayland"))["reason"] == "session"
    assert capture(["--snapshot"], dict(env, XDG_CURRENT_DESKTOP="GNOME"))["reason"] == "session"
    wm = subprocess.Popen(["openbox", "--sm-disable"], env=env, stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
    try:
        fixture = subprocess.Popen([sys.executable, "-I", __file__, "--window"], stdin=subprocess.PIPE, text=True, env=env)
        try:
            first, button = locate(env, 130, 110)
            fixture.stdin.write("move\n")
            fixture.stdin.flush()
            second, moved = locate(env, 290, 240)
            assert (second["x"] - first["x"], second["y"] - first["y"]) == (moved["x"] - button["x"], moved["y"] - button["y"])
            isolated = capture(["--snapshot"], dict(env, DBUS_SESSION_BUS_ADDRESS="tcp:host=127.0.0.1,port=1"))
            assert isolated == {"status":"partial", "reason":"accessibility", "windows":[second], "elements":[]}
        finally:
            fixture.terminate()
            fixture.wait(timeout=5)
    finally:
        wm.terminate()
        wm.wait(timeout=5)
    print("Passed Xvfb/Openbox/GTK geometry, movement, password/hidden field exclusion and disabled sessions")


if __name__ == "__main__":
    if sys.argv[1:] == ["--window"]:
        window_fixture()
    else:
        test()
