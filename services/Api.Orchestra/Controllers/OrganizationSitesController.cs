using Models.Commands;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

/// <summary>Площадки организации для текущей учётной записи через её подтверждённый узел Global.</summary>
[ApiController, Authorize(Policy = "operator"), Route("api/v1/managed/organization/sites")]
public sealed class OrganizationSitesController(ManagedNetwork network, ParentAuthorization peers,
    IHttpClientFactory clients, NodeOptions options) : ControllerBase
{
    /// <summary>Возвращает только сводку прямых Local организации и число их зарегистрированных Agent.</summary>
    [HttpGet, RequireCurrentAccount, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ApiCapability("managed.organization.sites.read", "Просмотреть площадки текущей организации", "global")]
    public Task<IActionResult> Get(CancellationToken ct) => Read(null, ct);

    /// <summary>Возвращает владельцу инвентарь одной активной площадки своей организации.</summary>
    [HttpGet("{siteId:guid}/stations"), RequireCurrentAccount, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ApiCapability("managed.organization.stations.read", "Инвентарь площадки владельца", "global")]
    public Task<IActionResult> Stations(Guid siteId, CancellationToken ct) => Read(siteId, ct);

    private async Task<IActionResult> Read(Guid? siteId, CancellationToken ct)
    {
        if (LiveAccountBoundary.Decide(User, true, false) != LiveAccountBoundary.Decision.Validate ||
            !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) || actor == Guid.Empty)
            return Forbid();

        using var client = clients.CreateClient(LiveDeviceBoundary.ClientName);
        var parent = await peers.CheckRequiredAsync(Request.Headers, client, options.AuthUrl, ct);
        if (parent.Status == LiveSessionResult.Unavailable) return StatusCode(503);
        if (parent is not { Status: LiveSessionResult.Active, Kind: "global", Identity: { } globalId })
            return Forbid();

        var session = await LiveAccountSession.CheckAsync(client, LiveAccountSession.Endpoint(options.AuthUrl),
            Request.Headers.Authorization.ToString(), ct);
        if (session == LiveSessionResult.Unavailable) return StatusCode(503);
        if (session != LiveSessionResult.Active) return Unauthorized();
        object? result = siteId is Guid id
            ? network.OrganizationStations(globalId, actor, id)
            : network.OrganizationSites(globalId, actor);
        return result is null ? Forbid() : Ok(result);
    }
}
