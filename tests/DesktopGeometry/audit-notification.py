"""Correlate one native Notify call with this test's Electron process on a new, private bus."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from gi.repository import Gio, GLib

if __name__ != "__main__" or len(sys.argv) != 1:
    raise SystemExit("Run this test directly")
# Always create a new bus, even when the caller has a desktop session.
env = os.environ.copy()
private_bus = Gio.TestDBus.new(Gio.TestDBusFlags.NONE)
private_bus.up()
env["DBUS_SESSION_BUS_ADDRESS"] = private_bus.get_bus_address()
name = "org.freedesktop.Notifications"
path = "/org/freedesktop/Notifications"
connection = Gio.bus_get_sync(Gio.BusType.SESSION, None)


def bus(method, signature, args):
    return connection.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                                method, GLib.Variant(signature, args), None, Gio.DBusCallFlags.NONE,
                                2000, None).unpack()[0]


# Do not replace an existing notification service.
if bus("RequestName", "(su)", (name, 4)) != 1:
    raise RuntimeError("Test bus not empty")
info = Gio.DBusNodeInfo.new_for_xml("""
<node><interface name="org.freedesktop.Notifications">
<method name="GetCapabilities"><arg type="as" direction="out"/></method>
<method name="GetServerInformation"><arg type="s" direction="out"/><arg type="s" direction="out"/>
<arg type="s" direction="out"/><arg type="s" direction="out"/></method>
<method name="CloseNotification"><arg type="u"/></method>
<method name="Notify"><arg type="s"/><arg type="u"/><arg type="s"/><arg type="s"/><arg type="s"/>
<arg type="as"/><arg type="a{sv}"/><arg type="i"/><arg type="u" direction="out"/></method>
</interface></node>""")
events = []


def receive(conn, sender, obj, interface, method, params, invocation):
    if method == "Notify":
        title, body = params.unpack()[3:5]
        pid = bus("GetConnectionUnixProcessID", "(s)", (sender,))
        events.append(pid == process.pid and title == "AuditDesktop · Сообщения"
                      and body == "Новое сообщение от контакта")
        reply = GLib.Variant("(u)", (1,))
    elif method == "GetCapabilities":
        reply = GLib.Variant("(as)", (["body", "actions"],))
    elif method == "GetServerInformation":
        reply = GLib.Variant("(ssss)", ("fixture", "fixture", "1.0", "1.2"))
    else:
        reply = GLib.Variant("()", ())
    invocation.return_value(reply)


connection.register_object(path, info.interfaces[0], receive, None, None)
loop = GLib.MainLoop()


def check_exit():
    if process.poll() is not None:
        loop.quit()
        return False
    return True


with tempfile.TemporaryDirectory(prefix="audit-notification-") as home:
    env = dict(env, HOME=home, XDG_CONFIG_HOME=home, XDG_CACHE_HOME=home, MYSTIC_NOTICE_FIXTURE="1")
    with subprocess.Popen(["desktop/node_modules/electron/dist/electron", "--disable-setuid-sandbox",
                           str(Path(__file__).with_suffix(".cjs"))],
                          env=env) as process:
        try:
            GLib.timeout_add(100, check_exit)
            GLib.timeout_add_seconds(25, loop.quit)
            loop.run()
            if process.poll() != 0 or events != [True]:
                raise RuntimeError(f"Native notification failed, status={process.poll()}, calls={len(events)}")
        finally:
            if process.poll() is None:
                process.kill()
connection.close_sync(None)
private_bus.stop()
print("One neutral D-Bus notification from the expected Electron process, no duplicate")
