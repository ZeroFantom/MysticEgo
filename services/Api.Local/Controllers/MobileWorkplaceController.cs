using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Local.Controllers;

/// <summary>Read-only workplace presence on an explicitly provisioned, direct TLS listener.</summary>
[ApiController, Authorize(Policy = "operator"), RequireCurrentAccount]
[Route("api/v1/mobile-workplace"), ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class MobileWorkplaceController(NodeOptions node, IConfiguration config, IHttpClientFactory clients) : ControllerBase
{
    /// <summary>Requires direct local ingress, a device binding and current organization membership.</summary>
    [HttpGet("status"), SkipTool]
    public async Task<IActionResult> Status(CancellationToken ct)
    {
        if (!node.Managed || !config.GetValue<bool>("MobileWorkplace:Enabled")) return NotFound();
        if (!config.GetValue<bool>("Node:RequireLiveAccountSession")) return StatusCode(503);
        var peer = HttpContext.Connection.RemoteIpAddress;
        if (peer?.IsIPv4MappedToIPv6 == true) peer = peer.MapToIPv4();
        if (!Request.IsHttps || peer == null || IPAddress.IsLoopback(peer) || !ClubLan.PrivateAddress(peer)
            || Request.Headers.Keys.Any(k => k.StartsWith("X-Forwarded-", StringComparison.OrdinalIgnoreCase)
                || k.Equals("Forwarded", StringComparison.OrdinalIgnoreCase) || k.Equals("X-Real-IP", StringComparison.OrdinalIgnoreCase))
            || !System.Net.IPNetwork.TryParse(config["MobileWorkplace:Subnet"], out var subnet) || !subnet.Contains(peer))
            return Forbid();

        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) || actor == Guid.Empty
            || !Guid.TryParse(node.IdentityId, out var localId) || !Guid.TryParse(node.GlobalId, out var globalId))
            return Forbid();
        var binding = Request.Cookies["__Secure-MysticWorkBinding"];
        if (binding is not { Length: 64 } || !binding.All(char.IsAsciiHexDigit)) return Forbid();
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(binding)));
        if (!Guid.TryParse(config[$"MobileWorkplace:Bindings:{hash}"], out var owner) || owner != actor)
            return Forbid();
        if (!Uri.TryCreate(node.OrchestraUrl, UriKind.Absolute, out var central) || central.Scheme != Uri.UriSchemeHttps
            || central.AbsolutePath != "/" || central.UserInfo.Length + central.Query.Length + central.Fragment.Length != 0)
            return StatusCode(503);
        var endpoint = new Uri(central, $"/api/v1/mobile-site-membership/{globalId:D}/{localId:D}");
        using var client = clients.CreateClient("mysticego-live-session");
        var result = await LiveAccountSession.CheckAsync(client, endpoint, Request.Headers.Authorization.ToString(), ct);
        if (result == LiveSessionResult.Unavailable) return StatusCode(503);
        if (result != LiveSessionResult.Active) return Forbid();
        return Ok(new { localId, globalId, site = node.DisplayName, mode = "agent-presence" });
    }
}
