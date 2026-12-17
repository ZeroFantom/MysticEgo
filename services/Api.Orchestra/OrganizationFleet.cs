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

// One Orchestra receipt time and one freshness boundary for all rows of a response.
// Retain the time for stale rows, never their inventory, error text or transport details.
internal readonly record struct FleetObservation(ReportState State, DateTimeOffset? Seen, AgentPlatformInventory? Inventory)
{
    internal static FleetObservation Read(ManagedNode node, StationObservation? report, DateTimeOffset now, DateTimeOffset? previous)
    {
        if (!node.Enabled) return new(ReportState.Disabled, null, null);
        if (report is null) return previous is null
            ? new(ReportState.Missing, null, null)
            : new(ReportState.Stale, previous, null);
        if (!report.FreshAt(now)) return new(ReportState.Stale, report.Seen, null);
        var confirmed = report.Healthy.Contains(node.Kind) && string.IsNullOrWhiteSpace(report.Error);
        return new(confirmed ? ReportState.Current : ReportState.Issue, report.Seen,
            node.Kind == "agent" ? report.Inventory : null);
    }
}
