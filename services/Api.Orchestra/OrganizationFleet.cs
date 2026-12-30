using System.Text.Json.Serialization;
using MysticEgo.Deployment;

namespace MysticEgo.Api.Orchestra;

/// <summary>Качество последнего отчёта о роли. Не даёт разрешения на выполнение команд.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<ReportState>))]
public enum ReportState
{
    /// <summary>Роль подтвердила работу без ошибки.</summary>
    [JsonStringEnumMemberName("current")] Current,
    /// <summary>Станция передала ошибку или пока не подтвердила работу роли.</summary>
    [JsonStringEnumMemberName("issue")] Issue,
    /// <summary>Истёк срок актуальности отчёта.</summary>
    [JsonStringEnumMemberName("stale")] Stale,
    /// <summary>Принятых отчётов нет.</summary>
    [JsonStringEnumMemberName("missing")] Missing,
    /// <summary>Регистрация отключена.</summary>
    [JsonStringEnumMemberName("disabled")] Disabled
}

/// <summary>Количество прямых Agent площадки по взаимоисключающим состояниям.</summary>
public sealed record AgentReportCounts(int Current, int Issue, int Stale, int Missing, int Disabled)
{
    internal static AgentReportCounts Count(IEnumerable<ReportState> states)
    {
        var counts = states.CountBy(s => s).ToDictionary();
        return new(counts.GetValueOrDefault(ReportState.Current), counts.GetValueOrDefault(ReportState.Issue),
            counts.GetValueOrDefault(ReportState.Stale), counts.GetValueOrDefault(ReportState.Missing),
            counts.GetValueOrDefault(ReportState.Disabled));
    }
}

/// <summary>Сводка площадки. Параметры первичного подключения предназначены только для владельца.</summary>
public sealed record OrganizationLocalSite(Guid Id, string Name, bool Enabled, int RegisteredAgents,
    DateTimeOffset? LastReportAt, ReportState ReportState, AgentReportCounts AgentReports,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Mode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? PublicUrl);

/// <summary>Площадки подтверждённого Global без имён станций и личных устройств.</summary>
public sealed record OrganizationSiteOverview(Guid GlobalId, string OrganizationName, bool CanManageSites,
    OrganizationLocalSite[] Sites);

/// <summary>Разрешённые поля одного Agent. Сведения об ОС выдаются только из актуального отчёта.</summary>
public sealed record SiteStation(Guid Id, string Name, bool Enabled, ReportState ReportState,
    DateTimeOffset? LastReportAt, AgentPlatformInventory? Inventory);

/// <summary>Станции одной площадки для владельца организации.</summary>
public sealed record SiteInventory(Guid SiteId, SiteStation[] Stations);

// A station can move between two sites managed by the same person. A valid account
// on both sites must still start a new request and wait for a report on the new route.
internal readonly record struct FleetRoute(Guid Global, Guid Local);

internal sealed class FleetTopology(IEnumerable<ManagedNode> nodes, Guid root)
{
    // Reject ambiguous IDs rather than authorizing one row and reading a different one.
    private readonly Dictionary<Guid, ManagedNode> index = nodes.Where(n => n.Id != Guid.Empty)
        .GroupBy(n => n.Id).Where(g => g.Count() == 1).ToDictionary(g => g.Key, g => g.Single());

    internal IEnumerable<ManagedNode> Nodes => index.Values;
    internal ManagedNode? Find(Guid id) => index.GetValueOrDefault(id);

    internal ManagedNode? Organization(ManagedNode node)
    {
        if (node.Kind == "global") return node.ParentId == root ? node : null;
        var site = node.Kind == "local" ? node : node.Kind == "agent" ? Find(node.ParentId) : null;
        if (site is not { Kind: "local" } || node.Kind == "agent" && !site.Enabled) return null;
        return Find(site.ParentId) is { Kind: "global", Enabled: true } org && org.ParentId == root ? org : null;
    }

    internal FleetRoute? Route(ManagedNode node) => node is { Enabled:true, Kind:"agent" } &&
        Organization(node) is { } org ? new(org.Id,node.ParentId) : null;
}

// One Orchestra receipt time and one freshness boundary for all rows of a response.
// Retain the time for stale rows, never their inventory, error text or transport details.
internal readonly record struct FleetObservation(ReportState State, DateTimeOffset? Seen, AgentPlatformInventory? Inventory,
    StationObservation? Visible = null)
{
    internal static FleetObservation Read(ManagedNode node, StationObservation? report, DateTimeOffset now, DateTimeOffset? previous)
    {
        if (!node.Enabled) return new(ReportState.Disabled, null, null);
        if (report is null) return previous is null
            ? new(ReportState.Missing, null, null)
            : new(ReportState.Stale, previous, null);
        if (!report.FreshAt(now)) return new(ReportState.Stale, report.Seen, null);
        var confirmed = report.Healthy.Contains(node.Kind) && string.IsNullOrWhiteSpace(report.Error);
        var inventory = node.Kind == "agent" ? report.Inventory : null;
        // The graph uses Healthy to draw a live badge. Never forward the station's
        // untrusted error text or mark a role as healthy when it reported an error.
        return new(confirmed ? ReportState.Current : ReportState.Issue, report.Seen, inventory,
            new(report.Seen, confirmed ? [node.Kind] : [], null, report.Link, inventory));
    }
}
