namespace MysticEgo.Deployment;

public sealed record StationCredential(string Kind, Guid IdentityId, string Secret);
public sealed record StationProfile(string Name, StationCredential[] Credentials, string PublicKey, string AvatarKey, string? LocalSsh=null, string? GlobalSsh=null, StationEndpoints? Endpoints=null)
{
    public static string[] RolesFor(string preset) => preset switch
    {
        "single" => ["global", "audit", "local", "agent"],
        "site" => ["local", "agent"],
        "local" => ["local"],
        "agent" => ["agent"],
        "home" => ["audit"],
        "global" => ["global"],
        _ => throw new ArgumentException("Неизвестный набор ролей")
    };
}
public sealed record StationRequest(string Name, string Preset, string? LocalSsh=null, string? GlobalSsh=null);
public sealed record StationReport(string[] Healthy, string? Error, StationLink? Link = null, string? Machine = null, AgentPlatformInventory? Inventory = null);
/// <summary>Coarse platform data from an enrolled Agent. No device or account identifiers.</summary>
public sealed record AgentPlatformInventory(string Platform, string Architecture, int LogicalProcessors, string? ServiceVersion = null)
{
    /// <summary>Returns a bounded inventory only for an enabled station with a single Agent role.</summary>
    public static AgentPlatformInventory? ForStation(string[] roles, bool enabled, AgentPlatformInventory? value) =>
        enabled && roles is ["agent"] && value is
        {
            Platform: "windows" or "linux" or "macos" or "other",
            Architecture: "x86" or "x64" or "arm" or "arm64" or "other",
            LogicalProcessors: >= 1 and <= 65536
        } ? value with { ServiceVersion = NormalizeVersion(value.ServiceVersion) } : null;

    private static string? NormalizeVersion(string? raw) =>
        raw is { Length: >= 3 and <= 43 } && raw.All(c => char.IsAsciiDigit(c) || c == '.') &&
        Version.TryParse(raw, out var parsed) ? parsed.ToString() : null;
}
public sealed record StationLink(double? LatencyMs, double? Mbps, DateTimeOffset MeasuredAt);
public sealed record StationDecision(bool Enabled, string? Reason = null);

public sealed record StationEndpoints(string AuthUrl, string OrchestraUrl, string? GlobalUrl, string? LocalUrl,
    string PublicUrl, string ParentId, string? OwnerLogin, string Mode, bool AllowLanHttp = false, string? GlobalId = null, string? LocalId = null,
    string? ReleasePublicKey = null, string? ReleasePrivateKey = null, string? GlobalReleaseKey = null, string? LocalReleaseKey = null,
    string? ClubAddress = null, string? ClubDescription = null);
