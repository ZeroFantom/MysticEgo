using System.Text.Json;

namespace MysticEgo.Api.Orchestra;

// All calls are serialized by StationRegistry. A missing or unreadable display
// checkpoint must not affect live authentication, enrolment or reporting.
internal sealed class StationReceipts
{
    private readonly string path;
    private readonly ILogger<StationRegistry>? logger;
    private readonly Dictionary<Guid, DateTimeOffset> seen;
    private bool dirty;
    private DateTimeOffset nextWrite;

    internal StationReceipts(string database, ILogger<StationRegistry>? logger)
    {
        this.logger = logger;
        path = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(database))!, "station-receipts.json");
        try
        {
            seen = File.Exists(path)
                ? JsonSerializer.Deserialize<Dictionary<Guid, DateTimeOffset>>(File.ReadAllBytes(path)) ?? []
                : [];
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            seen = [];
            logger?.LogWarning("Could not read the last station receipt times. Awaiting new reports.");
        }
    }

    internal DateTimeOffset? Last(Guid id, DateTimeOffset now) =>
        seen.TryGetValue(id, out var value) && value > DateTimeOffset.UnixEpoch && value <= now ? value : null;

    internal void Accept(Guid id, DateTimeOffset now)
    {
        seen[id] = now;
        dirty = true;
        // A busy club sends many reports per second. Batch across the entire fleet.
        if (now < nextWrite) return;
        nextWrite = now.AddSeconds(15);
        Flush();
    }

    internal void Forget(IEnumerable<Guid> ids)
    {
        var changed = false;
        foreach (var id in ids) changed |= seen.Remove(id);
        if (!changed) return;
        dirty = true;
        Flush();
    }

    internal void Flush()
    {
        if (!dirty) return;
        var pending = path + ".tmp";
        try
        {
            File.WriteAllBytes(pending, JsonSerializer.SerializeToUtf8Bytes(seen));
            File.Move(pending, path, true);
            dirty = false;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            logger?.LogWarning("Could not checkpoint station receipt times. Live reports remain available.");
        }
    }
}
