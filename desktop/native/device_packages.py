"""Audit's fixed Debian/Ubuntu catalogue. No shell, sudo or repository changes."""
import json
import re
import signal
import sys
from pathlib import Path

CATALOG = {
    "ratbagd": ("ratbagd",),
    "piper": ("ratbagd", "piper"),
    "solaar": ("solaar",),
    "openrgb": ("openrgb",),
}
# PackageKit enum values are bit indices for transaction flags.
ONLY_TRUSTED, SIMULATE = 1 << 1, 1 << 2
INSTALLING, FINISHED, SUCCESS = 12, 18, 1
PK = "org.freedesktop.PackageKit"
ROOT = "/org/freedesktop/PackageKit"
TX = PK + ".Transaction"
HOSTS = {
    "ubuntu": r"(?:[a-z]{2}\.)?archive\.ubuntu\.com|(?:security|ports)\.ubuntu\.com",
    "debian": r"(?:deb|security|ftp(?:\.[a-z]{2})?)\.debian\.org",
}


def trusted_id(cache, distro, name):
    """Check all ways APT can supply this exact candidate, including ties."""
    if name not in cache:
        return None
    package = cache[name]
    version = package.candidate
    if package.is_installed or not version or not version.origins or not version.downloadable:
        return None
    for origin in version.origins:
        if not (origin.trusted and origin.origin.lower() == distro
                and re.fullmatch(HOSTS[distro], origin.site)
                and origin.component in ("main", "universe")
                and re.fullmatch(r"[a-z0-9-]+", origin.archive)):
            return None
    source = version.origins[0]
    return f"{name};{version.version};{version.architecture};{distro}-{source.archive}-{source.component}"


def candidates(cache, distro):
    result = {}
    for key, names in CATALOG.items():
        required = [name for name in names if name not in cache or not cache[name].is_installed]
        ids = [trusted_id(cache, distro, name) for name in required]
        if ids and all(ids):
            result[key] = ids
    return result


def safe_plan(cache, distro, requested, changes):
    """Reject replacement, removal, upgrade, competing controllers and external dependencies."""
    seen = set()
    for action, package_id, _ in changes:
        action &= 0xffff  # high bits contain update severity
        if action == FINISHED:
            continue
        name, version, arch, repo = package_id.split(";")
        if action != INSTALLING or (name in CATALOG and not any(i.startswith(name + ";") for i in requested)):
            return False
        repo = re.sub(r"^\+(?:manual|auto):", "", repo)
        actual = f"{name};{version};{arch};{repo}"
        if actual != trusted_id(cache, distro, name):
            return False
        seen.add(actual)
    return set(requested) <= seen


def transaction(bus, ids, flags):
    # Use a raw transaction. PkTask in noninteractive mode can automatically
    # retry without ONLY_TRUSTED, accept keys or accept a licence.
    from gi.repository import Gio, GLib
    path, = bus.call_sync(PK, ROOT, PK, "CreateTransaction", None,
                          GLib.VariantType.new("(o)"), Gio.DBusCallFlags.NONE, 5000, None).unpack()
    changes = []
    loop = GLib.MainLoop()
    success = False

    def cancel(*unused):
        try:
            bus.call_sync(PK, path, TX, "Cancel", None, None, Gio.DBusCallFlags.NONE, 2000, None)
        except GLib.Error:
            pass  # The OS may already be committing an operation that cannot be interrupted.
        loop.quit()
        return True

    def receive(connection, sender, object_path, interface, name, args, *unused):
        nonlocal success
        if name == "Finished":
            success = args.unpack()[0] == SUCCESS
            loop.quit()
        elif name in ("ErrorCode", "RepoSignatureRequired", "EulaRequired", "MediaChangeRequired"):
            cancel()
        elif name == "Package":
            changes.append(args.unpack())
        elif name == "Packages":
            changes.extend(args.unpack()[0])

    subscription = bus.signal_subscribe(PK, TX, None, path, None, Gio.DBusSignalFlags.NONE, receive)
    timer = GLib.timeout_add_seconds(240, cancel)
    stop = GLib.unix_signal_add(GLib.PRIORITY_HIGH, signal.SIGTERM, cancel)
    try:
        # Keep PolicyKit prompts with the desktop's own authorization agent.
        bus.call_sync(PK, path, TX, "SetHints", GLib.Variant("(as)", (["interactive=true"],)),
                      None, Gio.DBusCallFlags.NONE, 5000, None)
        bus.call_sync(PK, path, TX, "InstallPackages", GLib.Variant("(tas)", (flags, ids)),
                      None, Gio.DBusCallFlags.NONE, 15000, None)
        loop.run()
    finally:
        GLib.source_remove(timer)
        GLib.source_remove(stop)
        bus.signal_unsubscribe(subscription)
    if not success:
        raise RuntimeError("PackageKit refused the transaction")
    return changes


def handle(action, distro, cache, bus):
    available = candidates(cache, distro)
    if action == "available":
        return list(available)
    ids = available.get(action)
    if not ids:
        return False
    plan = transaction(bus, ids, ONLY_TRUSTED | SIMULATE)
    if not safe_plan(cache, distro, ids, plan):
        return False
    transaction(bus, ids, ONLY_TRUSTED)
    return True


def secure_sources(config):
    # APT can flag an unsigned archive as trusted when local configuration
    # explicitly disables authentication. Never use these overrides for Audit.
    if any(config.find_b(key) for key in ("APT::Get::AllowUnauthenticated",
                                         "Acquire::AllowInsecureRepositories",
                                         "Acquire::AllowDowngradeToInsecureRepositories")):
        return False
    source = Path(config.find_file("Dir::Etc::sourcelist"))
    parts = Path(config.find_dir("Dir::Etc::sourceparts"))
    for path in [source, *parts.glob("*.list"), *parts.glob("*.sources")]:
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if re.search(r"\b(?:trusted|allow-insecure|allow-weak|allow-downgrade-to-insecure)"
                         r"\s*[:=]\s*(?:true|yes|1|on)\b", line.split("#")[0], re.I):
                return False
    return True


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in ("available", *CATALOG):
        return 2
    release = Path("/etc/os-release").read_text(encoding="utf-8")
    match = re.search(r'^ID="?(ubuntu|debian)"?$', release, re.MULTILINE)
    if not match:
        return 2
    import apt
    import apt_pkg
    from gi.repository import Gio, GLib
    bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
    backend, = bus.call_sync(PK, ROOT, "org.freedesktop.DBus.Properties", "Get",
                             GLib.Variant("(ss)", (PK, "BackendName")), None,
                             Gio.DBusCallFlags.NONE, 5000, None).unpack()
    if backend not in ("apt", "aptcc"):
        return 2
    with apt.Cache() as cache:
        if not secure_sources(apt_pkg.config):
            return 2
        print(json.dumps(handle(sys.argv[1], match[1], cache, bus)))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        sys.exit(1)  # No package lists, local names or diagnostics in the renderer.
