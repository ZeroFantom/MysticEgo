using System.Diagnostics;
using System.Runtime.InteropServices;

internal static class Program
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr window, string message, string title, uint type);

    private static int Main(string[] args)
    {
        var root = AppContext.BaseDirectory;
        try
        {
            var electron = Path.Combine(root, "runtime", "electron", "electron.exe");
            #if AUDIT_DESKTOP
            var mode = args.Length == 1 ? args[0] : "";
            if (args.Length > 1 || (mode != "" && mode != "--agent-desktop" && mode != "--local-desktop"))
                throw new ArgumentException("Неизвестный режим запуска.");
            var app = Path.Combine(root, "desktop", mode == "--local-desktop" ? "local" : "station");
#else
            var app = Path.Combine(root, "desktop", "control");
#endif
            if (!File.Exists(electron) || !File.Exists(Path.Combine(app, "main.mjs")))
                throw new FileNotFoundException("Распакуйте архив решения полностью, сохранив папки desktop и runtime рядом с приложением.");
            var start = new ProcessStartInfo(electron) { WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true };
            start.ArgumentList.Add(app);
#if AUDIT_DESKTOP
            if (mode == "--agent-desktop") start.ArgumentList.Add(mode);
#endif
            var dotnet = Path.Combine(root, "runtime", "win-x64", "dotnet.exe");
            if (File.Exists(dotnet)) start.Environment["MYSTICEGO_DOTNET"] = dotnet;
            start.Environment.Remove("ELECTRON_RUN_AS_NODE");
            using var child = Process.Start(start);
            return 0;
        }
        catch (Exception error)
        {
            MessageBoxW(IntPtr.Zero, error.Message, "MysticEgo", 0x10);
            return 1;
        }
    }
}
