"""One-shot local Plasma/X11 geometry for the explicitly enabled desktop companion."""
from collections import deque
import json
import os
import re
import sys
import time


def result(status, reason=None, windows=(), elements=()):
    return dict(status=status, reason=reason, windows=list(windows), elements=list(elements))


def local_x11():
    desktops = os.environ.get("XDG_CURRENT_DESKTOP", "").upper().split(":")
    return ("KDE" in desktops and os.environ.get("XDG_SESSION_TYPE") == "x11"
            and re.fullmatch(r"(?:unix/)?:\d+(?:\.\d+)?", os.environ.get("DISPLAY", "")) is not None)


def bounds(x, y, width, height):
    if (0 < width <= 65535 and 0 < height <= 65535 and
            -65535 <= x <= 65535 and -65535 <= y <= 65535):
        return dict(x=x, y=y, width=width, height=height)
    return None


def contains(outer, inner):
    return (outer["x"] <= inner["x"] and outer["y"] <= inner["y"]
            and inner["x"] + inner["width"] <= outer["x"] + outer["width"]
            and inner["y"] + inner["height"] <= outer["y"] + outer["height"])


def overlaps(a, b):
    return (a["x"] < b["x"] + b["width"] and b["x"] < a["x"] + a["width"]
            and a["y"] < b["y"] + b["height"] and b["y"] < a["y"] + a["height"])


def front_window(Gdk, figure_id=None):
    # Force the X11 backend at scale 1 so X coordinates and AT-SPI screen coordinates agree.
    display = Gdk.Display.get_default()
    if display is None:
        return None
    screen = display.get_default_screen()
    active = screen.get_active_window()
    if active is None:
        return None
    stack = screen.get_window_stack() or []
    covered = []
    for i in range(len(stack) - 1, -1, -1):
        window = stack[i]
        if not window.is_viewable():
            continue
        rect = window.get_frame_extents()
        frame = bounds(rect.x, rect.y, rect.width, rect.height)
        if frame is None:
            continue
        if window == active:
            if window.get_type_hint() not in (Gdk.WindowTypeHint.NORMAL, Gdk.WindowTypeHint.DIALOG):
                return None
            if any(contains(other, frame) for other in covered):
                return None
            hidden = bool(figure_id and figure_covered(stack[:i], figure_id, frame))
            return active, frame, covered, hidden
        # The companion approaches a control on a transparent surface. Its own
        # rectangular X11 bounds must not hide that control on the next read.
        # All other overlapping windows still exclude it.
        if figure_id:
            from gi.repository import GdkX11
            if GdkX11.X11Window.get_xid(window) == figure_id:
                continue
        covered.append(frame)
    return None


class Accessibility:
    """Use individual D-Bus methods: never request text, names, attributes, actions or cached records."""
    accessible = "org.a11y.atspi.Accessible"
    component = "org.a11y.atspi.Component"

    def __init__(self, Gio, GLib):
        self.gio = Gio
        self.glib = GLib
        self.deadline = time.monotonic() + 1.2
        self.calls = 0
        def connect(address):
            if not address.startswith("unix:") or ";" in address:
                raise ValueError()
            return Gio.DBusConnection.new_for_address_sync(address,
                Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
                None, None)
        session = connect(os.environ.get("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/%d/bus" % os.getuid()))
        try:
            address, = self.call(session, ("org.a11y.Bus", "/org/a11y/bus"),
                                 "org.a11y.Bus", "GetAddress")
        finally:
            session.close_sync(None)
        self.bus = connect(address)

    def call(self, bus, ref, interface, method, args=None):
        remaining = self.deadline - time.monotonic()
        self.calls += 1
        if remaining <= 0 or self.calls > 320:
            raise TimeoutError()
        return bus.call_sync(ref[0], ref[1], interface, method, args, None,
                             self.gio.DBusCallFlags.NO_AUTO_START, min(150, max(1, int(remaining * 1000))), None).unpack()

    def read(self, ref, method, args=None, interface=None):
        value, = self.call(self.bus, ref, interface or self.accessible, method, args)
        return value

    def children(self, ref):
        args = self.glib.Variant("(ss)", (self.accessible, "ChildCount"))
        count = self.read(ref, "Get", args, "org.freedesktop.DBus.Properties")
        for index in range(min(32, count)):
            child = self.read(ref, "GetChildAtIndex", self.glib.Variant("(i)", (index,)))
            if child[0].startswith(":") and child[1] != "/org/a11y/atspi/null":
                yield child

    def rect(self, ref):
        return bounds(*self.read(ref, "GetExtents", self.glib.Variant("(u)", (0,)), self.component))

    def state(self, ref):
        words = self.read(ref, "GetState")
        return sum(word << (32 * i) for i, word in enumerate(words[:2]))


def has(state, flag):
    return bool(state & (1 << int(flag)))


def controls(bus, Atspi, frame, covered):
    role, state = Atspi.Role, Atspi.StateType
    registry = ("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root")
    # Restrict traversal to the active top-level with matching screen bounds. No field or document tree.
    current = None
    for app in bus.children(registry):
        for window in bus.children(app):
            if bus.read(window, "GetRole") not in (role.FRAME, role.DIALOG, role.WINDOW):
                continue
            flags = bus.state(window)
            if not all(has(flags, f) for f in (state.ACTIVE, state.VISIBLE, state.SHOWING)):
                continue
            outer = bus.rect(window)
            if (outer and contains(frame, outer) and frame["width"] - outer["width"] <= 64
                    and frame["height"] - outer["height"] <= 128):
                current = window
                break
        if current:
            break
    if not current:
        return None
    roles = {role.PUSH_BUTTON: "button", role.TOGGLE_BUTTON: "button", role.PAGE_TAB: "tab",
             role.MENU: "menu", role.MENU_BAR: "menu", role.MENU_ITEM: "menu", role.TOOL_BAR: "toolbar"}
    containers = {role.PANEL, role.FILLER, role.ROOT_PANE, role.LAYERED_PANE, role.SPLIT_PANE,
                  role.SCROLL_PANE, role.VIEWPORT, role.GROUPING, role.PAGE_TAB_LIST, role.TOOL_BAR, role.MENU_BAR}
    queue = deque((child, 1) for child in bus.children(current))
    found = []
    visited = {current}
    while queue and len(visited) < 96 and len(found) < 24:
        ref, depth = queue.popleft()
        if ref in visited:
            continue
        visited.add(ref)
        kind = bus.read(ref, "GetRole")
        if kind not in roles and kind not in containers:
            continue
        flags = bus.state(ref)
        if has(flags, state.EDITABLE) or not all(has(flags, f) for f in (state.VISIBLE, state.SHOWING)):
            continue
        if kind in roles and has(flags, state.ENABLED) and has(flags, state.SENSITIVE):
            rect = bus.rect(ref)
            if rect and contains(frame, rect) and not any(overlaps(other, rect) for other in covered):
                found.append(dict(role=roles[kind], **rect))
        if depth < 7 and kind in containers:
            queue.extend((child, depth + 1) for child in bus.children(ref))
    return found


def figure_covered(below, figure_id, frame):
    # EWMH orders clients bottom to top. Fullscreen can win even over
    # ABOVE. Only pause if our own figure is actually below and enclosed.
    from gi.repository import GdkX11
    for window in below:
        if GdkX11.X11Window.get_xid(window) == figure_id:
            rect = window.get_frame_extents()
            figure = bounds(rect.x, rect.y, rect.width, rect.height)
            return figure is not None and contains(frame, figure)
    return False


def snapshot(figure_id=None):
    if not local_x11():
        return result("unavailable", "session")
    os.environ.update(GDK_BACKEND="x11", GDK_SCALE="1", GDK_DPI_SCALE="1")
    try:
        import gi
        gi.require_version("Gdk", "3.0")
        from gi.repository import Gdk
        Gdk.init_check([])
        target = front_window(Gdk, figure_id)
    except (ValueError, ImportError, RuntimeError, OSError):
        return result("unavailable", "windows")
    if not target:
        return result("partial", "inactive")
    _, frame, covered, hidden = target
    if hidden:
        return result("partial", "covered")
    try:
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi, Gio, GLib
        bus = Accessibility(Gio, GLib)
        try:
            elements = controls(bus, Atspi, frame, covered)
        finally:
            bus.bus.close_sync(None)
        if elements is not None and front_window(Gdk, figure_id) == target:
            return result("ok", windows=[frame], elements=elements)
    except Exception:
        # Transport errors from remote toolkits can contain sensitive strings; do not log them.
        pass
    if front_window(Gdk, figure_id) != target:
        return result("partial", "inactive")
    return result("partial", "accessibility", windows=[frame])


if __name__ == "__main__":
    try:
        output = result("unavailable", "inactive")
        if sys.argv[1:] == ["--snapshot"]:
            output = snapshot()
        elif (len(sys.argv) == 3 and sys.argv[1] == "--snapshot"
              and re.fullmatch(r"[1-9][0-9]{0,9}", sys.argv[2]) and int(sys.argv[2]) <= 0xffffffff):
            output = snapshot(int(sys.argv[2]))
    except Exception:
        output = result("unavailable", "windows")
    print(json.dumps(output))
