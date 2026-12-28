#!/usr/bin/env python3
"""Exercise the offline Mini APK only on a fresh, unlocked Android 35 CI emulator."""

import argparse
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET


SERIAL = "emulator-5554"
PACKAGE = "ru.isdarkline.mysticego.debug.minivrm"
COMPONENT = PACKAGE + "/ru.isdarkline.mysticego.MiniVrmActivity"
TITLE = "MysticEgo · Чиби"
READY = "Модель на экране"
PAUSED = "Воспроизведение приостановлено"
LAUNCH = "На рабочий экран"
SETTINGS = "Настройки Android"
LABELS = (READY, PAUSED, LAUNCH, SETTINGS, "Показать", "Отмена", "Танец", "Пауза",
          "Играть", "Подготовка модели…", "Загружаю 3D-модель…")
KNOWN = {label.casefold(): label for label in LABELS}


def adb(*args, timeout=16):
    # Never echo stdout/stderr, paths or arbitrary text from a device into a CI log.
    try:
        result = subprocess.run(["adb", "-s", SERIAL, *args], capture_output=True,
                                encoding="utf-8", errors="replace", timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(f"adb {args[0]}: {type(exc).__name__}") from None
    if result.returncode:
        raise RuntimeError(f"adb {args[0]} failed ({result.returncode})")
    return result.stdout.strip()


def shell(*args):
    return adb("shell", *args)


def guard():
    if os.getenv("GITHUB_ACTIONS") != "true" or os.getenv("ANDROID_SERIAL", SERIAL) != SERIAL:
        raise RuntimeError("Only a disposable GitHub Actions emulator is supported")
    if (adb("get-serialno") != SERIAL or shell("getprop", "ro.kernel.qemu") != "1"
            or shell("getprop", "ro.build.version.sdk") != "35"
            or shell("am", "get-current-user") != "0"):
        raise RuntimeError("Expected emulator-5554, QEMU, Android 35, owner profile")
    packages = shell("pm", "list", "packages", "-u", "--user", "0").splitlines()
    if "package:android" not in packages or f"package:{PACKAGE}" in packages:
        raise RuntimeError("A fresh emulator with no previous Mini installation is required")


def read_ui():
    # A fresh dump for each poll. /dev/tty is unreliable with a noninteractive runner.
    path = "/data/local/tmp/mysticego-mini-ui.xml"
    xml = shell(f"rm -f {path} && uiautomator dump {path} >/dev/null && cat {path}; rm -f {path}")
    try:
        tree = ET.fromstring(xml)
    except ET.ParseError:
        return {}
    labels = {}
    for node in tree.iter("node"):
        if node.get("package") != PACKAGE:
            continue
        text = node.get("text", "").strip()
        if text.startswith("Не удалось отрисовать модель"):
            raise RuntimeError("Mini reported a renderer failure. Check WebView and WebGL2.")
        label = KNOWN.get(text.casefold())
        if not label:
            continue
        labels[label] = None
        bounds = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
        if bounds and node.get("enabled") == node.get("clickable") == "true":
            x, y, right, bottom = map(int, bounds.groups())
            if right > x and bottom > y:
                labels[label] = ((x + right) // 2, (y + bottom) // 2)
    return labels


def wait_ui(button, status=None, *, tap=False):
    # Status alone can be left over from a previous pose. Enabled controls mean
    # MiniSession accepted the new frame revision from the renderer.
    end = time.monotonic() + 40
    while True:
        labels = read_ui()
        if labels.get(button) and (not status or status in labels):
            if tap:
                x, y = labels[button]
                shell("input", "tap", str(x), str(y))
            return
        if time.monotonic() >= end:
            summary = ", ".join(key + (" [active]" if value else "") for key, value in labels.items())
            raise RuntimeError(f"Timeout waiting for {button} / {status or '-'}; "
                               f"known Mini UI: {summary or 'no recognized controls'}")
        time.sleep(0.35)


def overlay_state(windows):
    # Restrict all visibility evidence to the titled WindowState. Never match
    # the launcher's surface or a stale reference in a transition history.
    blocks = re.split(r"(?m)^[ \t]*Window #\d+ Window\{", windows)[1:]
    if not blocks:
        raise RuntimeError("No WindowState entries in dumpsys window windows")
    matches = [b for b in blocks if TITLE + "}" in b.splitlines()[0]]
    if not matches:
        return "absent"
    if len(matches) != 1:
        return "duplicate"
    block = matches[0]
    if not re.search(r"\bpackage=" + re.escape(PACKAGE) + r"\b", block) or "ty=APPLICATION_OVERLAY" not in block:
        return "unexpected owner or type"
    if "mHasSurface=true" not in block or not re.search(r"\bisVisible(?:\(\))?=true\b", block):
        return "hidden"
    if "mDrawState=" in block and "mDrawState=HAS_DRAWN" not in block:
        return "not drawn"
    return "visible"


def wait_overlay(expected):
    end = time.monotonic() + 15
    while True:
        actual = overlay_state(shell("dumpsys", "window", "windows"))
        if actual == expected:
            return
        if time.monotonic() >= end:
            raise RuntimeError(f"WindowManager expected {expected} overlay, observed {actual}")
        time.sleep(0.4)


def launch():
    if "Status: ok" not in shell("am", "start", "-W", "-n", COMPONENT):
        raise RuntimeError("Could not start MiniVrmActivity")


def exercise():
    launch()
    wait_ui(LAUNCH, READY)
    pid = shell("pidof", PACKAGE)
    if not pid.isdigit():
        raise RuntimeError("No unique Mini process")
    print("WebGL first frame acknowledged", flush=True)
    wait_ui("Танец", READY, tap=True)
    wait_ui(LAUNCH, READY, tap=True)
    wait_ui("Отмена", SETTINGS, tap=True)
    wait_ui(LAUNCH, READY)
    wait_overlay("absent")
    print("Dance ready, permission prompt cancelled without overlay", flush=True)

    shell("appops", "set", "--user", "0", PACKAGE, "SYSTEM_ALERT_WINDOW", "allow")
    wait_ui(LAUNCH, READY, tap=True)
    wait_ui("Показать", tap=True)
    wait_overlay("visible")
    print("Confirmed Mini overlay with a visible surface", flush=True)
    launch()
    wait_ui("Пауза", READY, tap=True)
    wait_overlay("absent")
    wait_ui("Играть", PAUSED)
    if shell("pidof", PACKAGE) != pid:
        raise RuntimeError("Mini restarted instead of returning to the same process")


def diagnostics():
    # Restrict output to known graphics backends, GLES version and WebView version.
    try:
        renderer = shell("dumpsys", "SurfaceFlinger")
        backends = [v for v in ("SwiftShader", "ANGLE", "llvmpipe", "Vulkan", "OpenGL ES") if v in renderer]
        gles = shell("getprop", "ro.opengles.version")
        webview = re.search(r"Current WebView package[^\n]*?,\s*([0-9.]+)", shell("dumpsys", "webviewupdate"))
        print("Graphics:", backends, "GLES:", gles if gles.isdecimal() else "unknown",
              "WebView:", webview[1] if webview else "unknown", file=sys.stderr)
    except RuntimeError:
        print("Emulator graphics diagnostics unavailable", file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    apk = parser.parse_args().apk
    if not apk.is_file() or apk.suffix != ".apk":
        parser.error("Expected a Mini APK")
    guard()
    if "Success" not in adb("install", "-R", "-t", "--user", "0", str(apk.resolve()), timeout=90):
        raise RuntimeError("Mini APK installation failed")
    if not shell("pm", "path", "--user", "0", PACKAGE).startswith("package:"):
        raise RuntimeError("Expected Mini package missing")
    try:
        exercise()
    except RuntimeError:
        diagnostics()
        raise
    finally:
        # Only the fresh installation from this invocation can reach this point.
        if "Success" not in adb("uninstall", PACKAGE, timeout=30):
            raise RuntimeError("Could not remove the temporary Mini installation")
    print("PASS: returned to Mini, overlay removed, paused frame acknowledged")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        sys.exit(f"FAIL: {error}")
