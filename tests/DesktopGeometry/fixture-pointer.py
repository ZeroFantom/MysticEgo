"""Send one test gesture on the private Xvfb display opened by companion-input.sh."""
import ctypes as C
import os
from pathlib import Path
import re
import sys
import time

match = re.fullmatch(r":(\d+)(?:\.\d+)?", os.environ.get("DISPLAY", ""))
scratch = Path(os.environ["MYSTIC_TEST_SCRATCH"]).resolve()
if not match or Path(os.environ["XAUTHORITY"]).resolve() != scratch / "Xauthority":
    raise SystemExit("Test requires its own Xauthority")
pid = int(Path(f"/tmp/.X{match[1]}-lock").read_text().strip())
if Path(f"/proc/{pid}/exe").resolve().name != "Xvfb":
    raise SystemExit("Test requires its own virtual display")
x11 = C.CDLL("libX11.so.6")
xtest = C.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = C.c_void_p
display = C.c_void_p(x11.XOpenDisplay(None))
if not display.value:
    raise SystemExit("No test display")
for gesture in sys.argv[1:]:
    if gesture in ("down", "up"):
        xtest.XTestFakeButtonEvent(display, 1, int(gesture == "down"), 0)
    else:
        x, y = map(int, gesture.split(","))
        xtest.XTestFakeMotionEvent(display, -1, x, y, 0)
    x11.XSync(display, False)
    time.sleep(.015)
