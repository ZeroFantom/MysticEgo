using System.Globalization;
using System.Security.Claims;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MysticEgo.Api.Orchestra;

/// <summary>Read-only provider projection; never returns credentials, payment card data or raw provider JSON.</summary>
public sealed class InfrastructureBilling(TimewebApiClient cloud, IConfiguration config)
{
    private readonly SemaphoreSlim gate = new(1,1);
    private BillingSnapshot? cached;
    private DateTimeOffset nextAttempt;
    private string? bindingHash;
    public bool Configured => config.GetValue("Timeweb:Billing:Enabled",false) &&
        Guid.TryParse(config["DevelopmentTeam:OwnerId"],out var owner) && owner != Guid.Empty &&
        !string.IsNullOrWhiteSpace(config["Timeweb:Billing:Token"]);

    public sealed record ServiceCost(string Type,string? Id,string? Name,decimal? Cost,decimal? TotalCost);
    public sealed record BillingSnapshot(DateTimeOffset At,string? Currency,decimal? Balance,decimal? TotalBalance,
        decimal? HourlyFee,decimal? MonthlyFee,decimal? HoursLeft,ServiceCost[] Services,bool CostsAvailable,bool Truncated);

    private static decimal? Number(JsonNode? n) => n is JsonValue value &&
        decimal.TryParse(value.ToString(),NumberStyles.Float,CultureInfo.InvariantCulture,out var d) ? d : null;
    private static string? Text(JsonNode? n) => n is JsonValue v ? v.ToString()[..Math.Min(v.ToString().Length,160)] : null;
    public static BillingSnapshot Project(JsonObject finance,JsonObject? costs,DateTimeOffset at)
    {
        if(finance["finances"] is not JsonObject f) throw new InvalidDataException("Missing finances");
        var raw=costs?["services_costs"] as JsonArray;
        var items=raw?.OfType<JsonObject>().Take(500).Select(x=>new ServiceCost(
            Text(x["type"])??"unknown",Text(x["service_id"]),Text((x["info"] as JsonObject)?["name"]),
            Number(x["cost"]),Number(x["total_cost"]))).ToArray() ?? [];
        return new(at,Text(f["currency"]),Number(f["balance"]),Number(f["total_balance"]),
            Number(f["hourly_fee"]),Number(f["monthly_fee"]),Number(f["hours_left"]),items,raw is not null,raw?.Count>500);
    }
    public async Task<(BillingSnapshot? Snapshot,bool Stale)> Read(CancellationToken ct)
    {
        if(!Configured)return (null,false);
        await gate.WaitAsync(ct);
        try {
            var binding=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(config["DevelopmentTeam:OwnerId"]+"|"+config["Timeweb:Billing:Token"])));
            if(bindingHash!=binding){cached=null;nextAttempt=default;bindingHash=binding;}
            var now=DateTimeOffset.UtcNow;
            if(now<nextAttempt)return (cached,cached is null||now-cached.At>TimeSpan.FromSeconds(60));
            nextAttempt=now.AddSeconds(60);
            try {
                using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);
                deadline.CancelAfter(TimeSpan.FromSeconds(12));
                var finance=await cloud.GetBilling("account/finances",deadline.Token);
                JsonObject? costs=null;
                try {costs=await cloud.GetBilling("account/services/cost",deadline.Token);}
                catch(Exception e) when(e is HttpRequestException or System.Text.Json.JsonException or InvalidDataException or OperationCanceledException && !ct.IsCancellationRequested){}
                cached=Project(finance,costs,DateTimeOffset.UtcNow);
                return (cached,false);
            } catch(Exception e) when(e is HttpRequestException or System.Text.Json.JsonException or InvalidDataException or OperationCanceledException && !ct.IsCancellationRequested) {
                return (cached,true);
            }
        } finally {gate.Release();}
    }
}
[ApiController,Authorize(Policy="operator"),Route("api/v1/orchestra/billing")]
[ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class InfrastructureBillingController(InfrastructureBilling billing,DevelopmentTeam team,IConfiguration config):ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if(!team.IsOwner(User)||User.FindFirstValue("token_use")=="device"||
           !Guid.TryParse(config["DevelopmentTeam:OwnerId"],out var expected)||expected==Guid.Empty||
           !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var actual)||actual!=expected)return Forbid();
        var (snapshot,stale)=await billing.Read(ct);
        return Ok(new {configured=billing.Configured,snapshot,stale});
    }
}
