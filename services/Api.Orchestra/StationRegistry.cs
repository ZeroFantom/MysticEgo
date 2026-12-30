using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using MysticEgo.Deployment;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra;

public sealed record Station(Guid Id, string Name, string[] Roles, bool Enabled, string? Machine = null);
public sealed record StationObservation(DateTimeOffset Seen, string[] Healthy, string? Error, StationLink? Link = null, AgentPlatformInventory? Inventory = null)
{
    internal FleetRoute? Route { get; init; }
    internal bool FreshAt(DateTimeOffset now) => Seen <= now && now - Seen < TimeSpan.FromSeconds(30);
}

public sealed class StationRegistry(IConfiguration config, NodeOptions node, IHttpClientFactory http, TimeProvider? clock = null,
    ILogger<StationRegistry>? logger = null) : IDisposable
{
    private readonly TimeProvider time = clock ?? TimeProvider.System;
    private readonly object gate = new();
    private readonly Dictionary<Guid, StationObservation> reports = new();
    private readonly SemaphoreSlim createLock = new(1);
    private readonly string path = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(node.DataPath))!, "stations.json");
    // Display-only checkpoint. Never deserialize these timestamps into live reports.
    private readonly StationReceipts receipts = new(node.DataPath, logger);

    public void Dispose() => FlushReceipts();

    public void FlushReceipts()
    {
        lock (gate) receipts.Flush();
    }

    internal bool RegistrationsActive(params ManagedNode[] chain)
    {
        lock (gate)
        {
            var rows = Load();
            return chain.All(n => n.Enabled && rows.Any(s => s.Id == n.Id && s.Enabled &&
                s.Roles is [var role] && role == n.Kind));
        }
    }

    // Older installations can disable a registration separately from the managed topology.
    internal ManagedNode[] RespectRevocations(ManagedNode[] nodes)
    {
        lock (gate)
        {
            var revoked = Load().Where(row => !row.Enabled).Select(row => row.Id).ToHashSet();
            return nodes.Select(n => revoked.Contains(n.Id) ? n with { Enabled = false } : n).ToArray();
        }
    }

    private static ManagedNode[] DisplayNodes(ManagedNode[] nodes, List<Station> registrations)
    {
        var rows = registrations.ToLookup(row => row.Id);
        // Older registries may omit a managed entry. An explicit revocation,
        // duplicate or conflicting role must never be treated as an active one.
        return nodes.Select(n => rows.Contains(n.Id) &&
            (rows[n.Id].Count() != 1 || rows[n.Id].First() is not { Enabled: true, Roles: [var role] } || role != n.Kind)
            ? n with { Enabled = false } : n).ToArray();
    }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private List<Station> Load() => File.Exists(path)
        ? JsonSerializer.Deserialize<List<Station>>(File.ReadAllText(path), Json)! : [];
    private void Save(List<Station> stations)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(stations, Json));
        File.Move(path + ".tmp", path, true);
    }
    internal FleetTopology Topology()
    {
        lock (gate) return Topology(Load());
    }

    private FleetTopology Topology(List<Station> rows) =>
        new(DisplayNodes(ManagedNetwork.ReadNodes(node.DataPath), rows),
            Guid.TryParse(node.NodeId, out var root) ? root : Guid.Empty);

    public object List()
    {
        lock (gate)
        {
            var rows = Load();
            var topology = Topology(rows);
            var registered = rows.Where(row => row.Roles is ["global" or "local" or "agent"])
                .Select(row => row.Id).ToHashSet();
            var visible = topology.Nodes.Where(n => registered.Contains(n.Id) && topology.Organization(n) is not null).ToArray();
            var snapshot = FleetSnapshot(topology, visible);
            return visible.Select(n => new { n.Id, n.Name, Roles = new[] { n.Kind }, n.Enabled,
                report = snapshot[n.Id].Visible is { } report ? report with { Inventory = null } : null }).ToArray();
        }
    }

    public async Task<StationProfile> Create(StationRequest request, string authorization, CancellationToken ct, bool requireUniqueName = true, string? machine = null)
    {
        if (!Regex.IsMatch(request.Name ?? "", @"^[\p{L}\p{N} _.-]{1,64}$") || string.IsNullOrWhiteSpace(request.Name))
            throw new ArgumentException("Имя ПК должно содержать 1–64 символа");
        var roles = StationProfile.RolesFor(request.Preset);
        foreach(var host in new[]{request.LocalSsh,request.GlobalSsh}.Where(h=>!string.IsNullOrWhiteSpace(h)))
            if(!Regex.IsMatch(host!,@"^[a-zA-Z0-9_][a-zA-Z0-9._-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$"))
                throw new ArgumentException("Адрес родителя должен иметь вид user@host");
        var publicKey = await File.ReadAllTextAsync(config["Authorization:Jwt:PublicKeyPath"]!, ct);
        var syncKey = config["Avatar:SyncKey"] ?? "";
        await createLock.WaitAsync(ct);
        var credentials = new List<StationCredential>();
        using var client = http.CreateClient();
        client.BaseAddress = new Uri(node.AuthUrl);
        client.DefaultRequestHeaders.Authorization = AuthenticationHeaderValue.Parse(authorization);
        try
        {
            lock (gate)
                if (requireUniqueName && Load().Any(s => s.Name.Equals(request.Name, StringComparison.OrdinalIgnoreCase)))
                    throw new ArgumentException("Такое имя ПК уже зарегистрировано");
            foreach (var role in roles)
            {
                using var result = await client.PostAsJsonAsync("/api/identities/provision", new { name = request.Name + "/" + role, kind = role }, ct);
                result.EnsureSuccessStatusCode();
                credentials.Add((await result.Content.ReadFromJsonAsync<StationCredential>(cancellationToken:ct))!);
            }
            lock (gate)
            {
                var stations = Load();
                stations.Add(new Station(credentials[0].IdentityId, request.Name, roles, true, machine));
                Save(stations);
            }
            return new(request.Name, credentials.ToArray(), publicKey, syncKey, request.LocalSsh, request.GlobalSsh);
        }
        catch
        {
            foreach (var id in credentials)
            {
                try { using var result = await client.PostAsync($"/api/identities/{id.IdentityId}/revoke",null); }
                catch (HttpRequestException) { }
            }
            throw;
        }
        finally { createLock.Release(); }
    }
    public bool MachineInUse(string machine, params string[] kinds)
    {
        lock (gate) return Load().Any(x => x.Machine == machine && x.Roles.Intersect(kinds).Any());
    }

    public StationObservation? Observation(Guid id)
    {
        lock (gate)
        {
            var report = reports.GetValueOrDefault(id);
            return report?.FreshAt(time.GetUtcNow()) == true ? report : null;
        }
    }
    internal Dictionary<Guid, FleetObservation> FleetSnapshot(FleetTopology topology, IEnumerable<ManagedNode> scope)
    {
        lock (gate)
        {
            var now = time.GetUtcNow();
            return scope.ToDictionary(s => s.Id, s =>
            {
                var report = reports.GetValueOrDefault(s.Id);
                if (s.Enabled && s.Kind == "agent" && report is not null &&
                    (report.Route is null || report.Route != topology.Route(s)))
                    return new FleetObservation(ReportState.Missing, null, null);
                return FleetObservation.Read(s, report, now, receipts.Last(s.Id, now));
            });
        }
    }

    // A parent can be re-enabled before the previous 30-second window expires.
    // Its children need another check-in before they can be advertised as online.
    private void ForgetReports(Guid id)
    {
        var ids = reports.Where(item => item.Value.Route is { } route && (route.Global == id || route.Local == id))
            .Select(item => item.Key).Append(id).ToArray();
        // Preserve the internal report used by existing diagnostics. Only invalidate
        // its display binding when a parent rather than the station itself is disabled.
        reports.Remove(id);
        foreach (var child in ids)
            if (child != id) reports[child] = reports[child] with { Route = null };
        receipts.Forget(ids);
    }

    public bool SetEnabled(Guid id, bool enabled) => UpdateNode(id, null, enabled);

    public bool UpdateNode(Guid id, string? name, bool enabled)
    {
        lock (gate)
        {
            var rows = Load();
            var index = rows.FindIndex(s => s.Id == id);
            if (index < 0) return false;
            rows[index] = rows[index] with { Enabled = enabled, Name = name ?? rows[index].Name };
            if (!enabled) ForgetReports(id);
            Save(rows);
            return true;
        }
    }

    public async Task Remove(Guid id, string authorization)
    {
        lock (gate)
        {
            var rows = Load();
            rows.RemoveAll(x => x.Id == id);
            ForgetReports(id);
            Save(rows);
        }
        try
        {
            using var client = http.CreateClient();
            client.DefaultRequestHeaders.Authorization = AuthenticationHeaderValue.Parse(authorization);
            using var result = await client.PostAsync(node.AuthUrl.TrimEnd('/') + $"/api/identities/{id}/revoke", null);
        }
        catch (HttpRequestException) { }
    }
    public StationDecision? CheckIn(Guid id, StationReport report)
    {
        lock (gate)
        {
            var rows = Load();
            var index = rows.FindIndex(s => s.Id == id);
            if (index < 0) return null;
            var row = rows[index];
            if (!row.Enabled) return new(false);
            var healthy = row.Roles.Intersect(report.Healthy ?? []).ToArray();
            string? reason = null;
            if (row.Roles.Any(role => role is "global" or "local" or "agent"))
            {
                if (report.Machine is null || !Regex.IsMatch(report.Machine, "^[a-f0-9]{64}$"))
                    reason = "Запустите узел из актуального комплекта MysticEgo.";
                else if (report.Machine == node.MachineFingerprint ||
                    rows.Any(other => other.Id != id && other.Machine == report.Machine && other.Roles.Any(role => role is "global" or "local" or "agent")))
                    reason = "На этом компьютере уже закреплена другая роль MysticEgo.";
                else if (row.Machine is not null && row.Machine != report.Machine)
                    reason = "Конфигурация уже закреплена за другим компьютером.";
                else if (row.Machine is null && row.Enabled)
                {
                    row = row with { Machine = report.Machine };
                    rows[index] = row;
                    Save(rows);
                }
            }
            // A rejected identity must not create or refresh evidence of a station's presence.
            if (reason is not null) return new(false, reason);
            FleetRoute? route = null;
            if (row.Roles is ["agent"])
            {
                // Capture the route at receipt, not at the first subsequent inventory request.
                try
                {
                    var topology = Topology(rows);
                    if (topology.Find(id) is { } agent) route = topology.Route(agent);
                }
                catch (Exception error) when (error is JsonException or IOException or UnauthorizedAccessException)
                {
                    logger?.LogWarning("Agent report has no confirmed display assignment. Awaiting a new check-in.");
                }
            }
            reports[id] = new(time.GetUtcNow(), healthy, report.Error is { Length: > 300 } e ? e[..300] : report.Error, report.Link,
                AgentPlatformInventory.ForStation(row.Roles, row.Enabled, report.Inventory)) { Route = route };
            if (route is not null || row.Roles is ["local"]) receipts.Accept(id, reports[id].Seen);
            return new(row.Enabled);
        }
    }
}
