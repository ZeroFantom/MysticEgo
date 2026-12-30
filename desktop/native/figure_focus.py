"""Temporarily change only the ICCCM input hint on the invoking companion's own X11 window."""
import ctypes as C
import os
import re
import sys


def configure(window, mode):
    lib = C.CDLL("libX11.so.6")
    ptr, atom = C.c_void_p, C.c_ulong
    def bind(name, result, *arguments):
        fn = getattr(lib, name)
        fn.restype, fn.argtypes = result, arguments
        return fn
    open_display = bind("XOpenDisplay", ptr, C.c_char_p)
    close_display = bind("XCloseDisplay", C.c_int, ptr)
    intern = bind("XInternAtom", atom, ptr, C.c_char_p, C.c_int)
    get = bind("XGetWindowProperty", C.c_int, ptr, atom, atom, C.c_long, C.c_long, C.c_int, atom,
               C.POINTER(atom), C.POINTER(C.c_int), C.POINTER(atom), C.POINTER(atom), C.POINTER(ptr))
    change = bind("XChangeProperty", C.c_int, ptr, atom, atom, atom, C.c_int, C.c_int, ptr, C.c_int)
    delete = bind("XDeleteProperty", C.c_int, ptr, atom, atom)
    free = bind("XFree", C.c_int, ptr)

    display = open_display(None)
    if not display:
        raise ValueError()
    try:
        def words(prop, expected):
            actual, fmt, count, extra, data = atom(), C.c_int(), atom(), atom(), ptr()
            status = get(display, window, prop, 0, 32, 0, expected,
                         C.byref(actual), C.byref(fmt), C.byref(count), C.byref(extra), C.byref(data))
            try:
                if status != 0:
                    raise ValueError()
                if actual.value == 0:
                    return None
                if actual.value != expected or fmt.value != 32 or extra.value:
                    raise ValueError()
                return list(C.cast(data, C.POINTER(atom))[:count.value])
            finally:
                if data:
                    free(data)

        pid_property = intern(display, b"_NET_WM_PID", True)
        if not pid_property or words(pid_property, 6) != [os.getppid()]:  # XA_CARDINAL
            raise ValueError()
        prop = intern(display, b"WM_HINTS", False)
        current = words(prop, prop)
        if current is not None and len(current) < 2:
            raise ValueError()
        hints = current if current is not None else [0] * 9
        if mode == "enter":
            previous = "missing" if current is None else f"{hints[0] & 1}-{hints[1]}"
            flags, input_value = 1, 0
        elif mode == "missing":
            previous, flags, input_value = "", 0, 0
        else:
            match = re.fullmatch(r"([01])-(\d{1,10})", mode)
            if not match or int(match[2]) > 0xffffffff:
                raise ValueError()
            previous, flags, input_value = "", int(match[1]), int(match[2])
        hints[0] = (hints[0] & ~1) | flags
        hints[1] = input_value
        if mode == "missing" and not hints[0]:
            delete(display, window, prop)
        else:
            change(display, window, prop, prop, 32, 0, (atom * len(hints))(*hints), len(hints))
        return previous
    finally:
        close_display(display)


if __name__ == "__main__":
    try:
        if not re.fullmatch(r"(?:unix/)?:\d+(?:\.\d+)?", os.environ.get("DISPLAY", "")):
            raise ValueError()
        xid = int(sys.argv[1])
        if len(sys.argv) != 3 or not 0 < xid <= 0xffffffff:
            raise ValueError()
        print(configure(xid, sys.argv[2]))
    except (IndexError, ValueError, OSError):
        sys.exit(1)
