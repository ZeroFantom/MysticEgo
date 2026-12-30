using Models.Commands;
using System.Globalization;
using System.Net.Sockets;
using System.Text.Json;

[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("DiagnosticReportSmoke")]

namespace MysticEgo.Distributed;

[CommandContract("rgb.status", 1)]
[CommandDescription("Проверить установку OpenRGB и доступные для записи зоны локального SDK")]
public sealed class RgbStatusCommand : ICommand
{
    public async Task<CommandResult> ExecuteAsync(CommandContext ctx, CancellationToken ct = default) =>
        CommandResult.Ok(structured: await OpenRgbService.Local.Inspect(ctx.CallerLogin, ct));
}

[CommandContract("rgb.set", 1)]
[CommandArgument("device", "Ключ устройства из rgb.status")]
[CommandArgument("zone", "Номер зоны из rgb.status", Type = typeof(int))]
[CommandArgument("color", "Цвет #RRGGBB или restore для восстановления", Example = "#8B5CF6")]
[CommandDescription("Изменить или восстановить цвет выбранной зоны OpenRGB в режиме Direct")]
[CommandRisk(CommandRisk.ChangesState, true, "node.command")]
public sealed class OpenRgbSetCommand : ICommand
{
    public Task<CommandResult> ExecuteAsync(CommandContext ctx, CancellationToken ct = default) =>
        OpenRgbService.Local.Set(ctx, ct);
}

internal sealed class OpenRgbService(Func<bool> installed, Func<CancellationToken, Task<Stream>> connect)
{
    internal sealed record ZoneStatus(int zone, string name, bool available, bool canRestore, string? reason);
    internal sealed record DeviceStatus(string device, string name, string mode, ZoneStatus[] zones);
    internal sealed record Status(bool available, bool installed, string? reason, DeviceStatus[] devices);
    private sealed record Snapshot(string Actor, uint[] Original, uint[] Applied);
    private readonly Dictionary<(string Device, int Zone), Snapshot> snapshots = [];
    private readonly SemaphoreSlim gate = new(1, 1);
    internal static readonly OpenRgbService Local = new(Installed, OpenRgbSdk.Connect);

    private const string Missing = "Установка OpenRGB не обнаружена в стандартном каталоге или по MYSTICEGO_OPENRGB_EXE.";
    private const string Offline = "Локальный SDK OpenRGB не отвечает. Проверьте сервер на 127.0.0.1:6742.";
    private const string Invalid = "Ответ SDK OpenRGB несовместим с протоколом v4 или список устройств изменился.";
    private const string Changed = "Устройство, режим или подсветка изменились. Обновите список зон.";

    // Only check standard installation locations or an explicit local override. Never search PATH,
    // start a process, install a package, or treat a file on disk as a connected controller.
    internal static bool Installed()
    {
        if (!OperatingSystem.IsWindows() && !OperatingSystem.IsLinux()) return false;
        string? configured = Environment.GetEnvironmentVariable("MYSTICEGO_OPENRGB_EXE");
        string[] candidates = !string.IsNullOrWhiteSpace(configured) ? [configured] :
            OperatingSystem.IsWindows() ?
            [
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "OpenRGB", "OpenRGB.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "OpenRGB", "OpenRGB.exe")
            ] : ["/usr/bin/openrgb", "/usr/local/bin/openrgb", "/opt/OpenRGB/openrgb"];
        return candidates.Any(IsLocalExecutable);
    }

    private static bool IsLocalExecutable(string path)
    {
        try
        {
            if (!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\") || path.StartsWith("//") ||
                !Path.GetFileName(path).Equals(OperatingSystem.IsWindows() ? "OpenRGB.exe" : "openrgb",
                    StringComparison.OrdinalIgnoreCase) || !File.Exists(path) ||
                (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return false;
            if (OperatingSystem.IsWindows()) return true;
            var mode = File.GetUnixFileMode(path);
            return (mode & (UnixFileMode.OtherWrite | UnixFileMode.GroupWrite)) == 0 &&
                   (mode & (UnixFileMode.UserExecute | UnixFileMode.GroupExecute | UnixFileMode.OtherExecute)) != 0;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException) { return false; }
    }

    private static string? Blocked(OpenRgbSdk.Device d, OpenRgbSdk.Device[] all, int zone)
    {
        if (d.Identity == null || all.Count(x => x.Identity == d.Identity) != 1)
            return "SDK не позволяет однозначно определить устройство.";
        if (!d.Direct) return "Требуется активный режим Direct с адресацией каждого светодиода.";
        if (zone < 0 || zone >= d.Zones.Length || d.Zones[zone].Count == 0) return "Зона отсутствует или пуста.";
        return null;
    }

    private static uint[] Colors(OpenRgbSdk.Device d, int zone) =>
        d.Colors.AsSpan(d.Zones[zone].Start, d.Zones[zone].Count).ToArray();

    private async Task<T> WithSdk<T>(Func<OpenRgbSdk, OpenRgbSdk.Device[], Task<T>> run,
        Func<bool, string, T> failed, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        if (!installed()) return failed(false, Missing);
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            await gate.WaitAsync(limit.Token);
            try
            {
                await using var stream = await connect(limit.Token);
                var sdk = new OpenRgbSdk(stream, limit.Token);
                return await run(sdk, await sdk.Discover());
            }
            finally { gate.Release(); }
        }
        catch (Exception e) when (e is InvalidDataException or EndOfStreamException) { return failed(true, Invalid); }
        catch (Exception e) when (e is IOException or SocketException ||
                                  e is OperationCanceledException && !ct.IsCancellationRequested)
        {
            return failed(true, Offline);
        }
    }

    internal Task<Status> Inspect(string? actor, CancellationToken ct) =>
        WithSdk<Status>((_, devices) =>
        {
            var entries = devices.Select(d => new DeviceStatus(d.Key, d.Name, d.Mode,
                d.Zones.Select((z, i) =>
                {
                    string? reason = Blocked(d, devices, i);
                    bool restore = reason == null && snapshots.TryGetValue((d.Key, i), out var prior) &&
                        prior.Actor == actor && prior.Applied.SequenceEqual(Colors(d, i));
                    return new ZoneStatus(i, z.Name, reason == null, restore, reason);
                }).ToArray())).ToArray();
            // Leave room for the SignalR execution envelope. Never return a partial device list.
            if (JsonSerializer.SerializeToUtf8Bytes(entries).Length > 24 * 1024)
                return Task.FromResult(new Status(false, true, "Список зон OpenRGB слишком велик для передачи.", []));
            bool ready = entries.Any(d => d.zones.Any(z => z.available));
            return Task.FromResult(new Status(ready, true, ready ? null :
                entries.Length == 0 ? "SDK не обнаружил устройств." : "Нет доступных для записи зон.", entries));
        }, (present, reason) => new(false, present, reason, []), ct);

    internal Task<CommandResult> Set(CommandContext ctx, CancellationToken ct)
    {
        // CommandRisk confirmation and node.command are enforced by NodeAccessPolicy before dispatch.
        string? actor = ctx.CallerLogin;
        if (string.IsNullOrWhiteSpace(actor))
            return Task.FromResult(CommandResult.Fail("rgb_identity", "Требуется подтверждённый пользователь."));
        string Arg(string key) => ctx.NamedArgs?.GetValueOrDefault(key)?.ToString() ?? "";
        string[] parts = ctx.NamedArgs is { Count: 3 } && string.IsNullOrWhiteSpace(ctx.RawArgs)
            ? [Arg("device"), Arg("zone"), Arg("color")]
            : ctx.NamedArgs is not { Count: > 0 } ? (ctx.RawArgs ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries) : [];
        if (parts is not [string device, string zone, string color] ||
            device.Length != 64 || !device.All(char.IsAsciiHexDigit) ||
            !int.TryParse(zone, NumberStyles.None, CultureInfo.InvariantCulture, out int index) || index is < 0 or >= 64 ||
            color != "restore" && (color.Length != 7 || color[0] != '#' || !color.Skip(1).All(char.IsAsciiHexDigit)))
            return Task.FromResult(CommandResult.Fail("invalid_rgb_target", "Выберите устройство, зону и цвет #RRGGBB или restore."));

        bool sent = false;
        return WithSdk<CommandResult>(async (sdk, devices) =>
        {
            var d = devices.FirstOrDefault(x => x.Key == device);
            if (d == null) return CommandResult.Fail("rgb_changed", Changed);
            if (Blocked(d, devices, index) is { } reason) return CommandResult.Fail("rgb_unavailable", reason);
            var key = (device, index);
            var original = Colors(d, index);
            snapshots.TryGetValue(key, out var saved);
            bool matches = saved != null && saved.Actor == actor && saved.Applied.SequenceEqual(original);
            uint[] requested;
            if (color == "restore")
            {
                if (!matches) return CommandResult.Fail("rgb_restore_unavailable", "Нет подходящего снимка зоны для этого пользователя.");
                requested = saved!.Original;
            }
            else
            {
                var rgb = Convert.FromHexString(color[1..]);
                uint value = (uint)(rgb[0] | rgb[1] << 8 | rgb[2] << 16);
                requested = Enumerable.Repeat(value, original.Length).ToArray();
            }

            // Revalidate the identity at this index and the exact colors immediately before writing.
            var fresh = await sdk.Read(d.Index);
            if (fresh.Key != device || !fresh.Colors.SequenceEqual(d.Colors)) return CommandResult.Fail("rgb_changed", Changed);
            if (color != "restore")
            {
                if (saved == null && snapshots.Count >= 128)
                    return CommandResult.Fail("rgb_snapshot_limit", "Сначала восстановите одну из изменённых зон.");
                snapshots[key] = new(actor, matches ? saved!.Original : original, requested);
            }
            sent = true;
            await sdk.WriteZone(d.Index, index, requested);
            var expected = (uint[])d.Colors.Clone();
            requested.CopyTo(expected, d.Zones[index].Start);
            for (int attempt = 0; attempt < 3; attempt++)
            {
                if (attempt > 0) await Task.Delay(60, ct);
                var updated = await sdk.Read(d.Index);
                if (updated.Key != device) break;
                if (updated.Colors.SequenceEqual(expected))
                {
                    if (color == "restore") snapshots.Remove(key);
                    return CommandResult.Ok("SDK OpenRGB подтвердил состояние зоны. Проверьте подсветку визуально.");
                }
                if (!updated.Colors.SequenceEqual(d.Colors)) break;
                if (attempt == 2 && color != "restore")
                {
                    // The SDK still reports the old state. Keep any earlier verified undo point.
                    if (saved == null) snapshots.Remove(key);
                    else snapshots[key] = saved;
                }
            }
            return CommandResult.Fail("rgb_unverified", "SDK не подтвердил результат. Проверьте состояние зоны.");
        }, (present, reason) => sent
            ? CommandResult.Fail("rgb_unverified", "Запись не подтверждена. " + reason)
            : CommandResult.Fail(present ? "rgb_sdk_unavailable" : "openrgb_missing", reason), ct);
    }
}
