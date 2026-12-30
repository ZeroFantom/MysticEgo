"""Generate offline damage checks from a clean Windows desktop package."""
import hashlib
import json
import re
import sys
from pathlib import Path


def generate(root):
    electron = (root / "runtime/electron/version").read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[1-9]\d*\.\d+\.\d+", electron):
        raise ValueError("Invalid Electron version")
    files = {}
    # Only immutable package files. Never hash local profiles or downloaded models.
    for pattern in (
        "AuditDesktop.*", "desktop/*.cjs", "desktop/*.mjs", "desktop/station/**/*",
        "desktop/control/**/*", "desktop/local/**/*", "desktop/dist/**/*",
        "runtime/electron/**/*", "runtime/win-x64/**/*",
        "runtime/app/bin/**/*", "runtime/avatars/mysticego.vrm",
    ):
        for path in sorted(root.glob(pattern)):
            if path.is_symlink():
                raise ValueError("Unexpected symbolic link")
            if path.is_file():
                with path.open("rb") as stream:
                    files[path.relative_to(root).as_posix()] = hashlib.file_digest(stream, "sha256").hexdigest()
    required = ("AuditDesktop.exe", "AuditDesktop.dll", "AuditDesktop.runtimeconfig.json",
                "runtime/win-x64/dotnet.exe", "runtime/app/bin/MysticEgo.Installer.dll",
                "runtime/electron/electron.exe", "desktop/station/main.mjs",
                "desktop/station/preload.cjs", "desktop/dist/index.html", "runtime/avatars/mysticego.vrm")
    for name in required:
        if name not in files or not (root / name).stat().st_size:
            raise ValueError("Missing or empty " + name)
    if not any(path.startswith("runtime/win-x64/shared/Microsoft.NETCore.App/10.0.") for path in files):
        raise ValueError("Missing .NET 10")
    (root / "desktop/audit-integrity.json").write_text(
        json.dumps({"electron": electron, "files": files}, sort_keys=True), encoding="utf-8")


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
