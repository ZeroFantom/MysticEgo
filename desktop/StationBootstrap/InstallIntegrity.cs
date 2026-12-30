using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;

internal static class InstallIntegrity
{
    // The distribution channel authenticates the installer. This local manifest
    // detects incomplete extraction and subsequent damage, not hostile tampering.
    internal static void Verify(string root)
    {
        using var manifest = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(root, "desktop", "audit-integrity.json")));
        var files = manifest.RootElement.GetProperty("files");
        foreach (var name in new[] {
            "AuditDesktop.exe", "AuditDesktop.dll", "AuditDesktop.runtimeconfig.json", "runtime/win-x64/dotnet.exe",
            "runtime/app/bin/MysticEgo.Installer.dll", "runtime/electron/electron.exe", "runtime/electron/version",
            "desktop/station/main.mjs", "desktop/station/preload.cjs", "desktop/dist/index.html", "runtime/avatars/mysticego.vrm"
        })
            if (!files.TryGetProperty(name, out _)) throw new InvalidDataException();
        foreach (var file in files.EnumerateObject())
        {
            if (file.Name.IndexOfAny(['\\', ':']) >= 0 || file.Name.Split('/').Any(s => s is "" or "." or ".."))
                throw new InvalidDataException();
            var path = Path.Combine(root, file.Name);
            using var stream = File.OpenRead(path);
            if (!string.Equals(Convert.ToHexString(SHA256.HashData(stream)), file.Value.GetString(), StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException();
        }
        var expected = Version.Parse(manifest.RootElement.GetProperty("electron").GetString()!);
        if (Environment.Version.Major != 10) throw new InvalidDataException();
        if (OperatingSystem.IsWindows())
        {
            var binary = FileVersionInfo.GetVersionInfo(Path.Combine(root, "runtime", "electron", "electron.exe"));
            if ((binary.FileMajorPart, binary.FileMinorPart, binary.FileBuildPart) != (expected.Major, expected.Minor, expected.Build))
                throw new InvalidDataException();
        }
    }
}
