using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

/// <summary>Checks the current human session against the enabled Local and its organization.</summary>
[ApiController, Authorize(Policy = "operator")]
[Route("api/v1/mobile-site-membership"), ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class MobileSiteMembershipController(ManagedNetwork network, IConfiguration config) : ControllerBase
{
    /// <summary>Resolves an unguessable provisioning locator to the enrolled Local HTTPS origin.</summary>
    [AllowAnonymous, HttpPost("resolve"), SkipTool, RequestSizeLimit(256)]
    public IActionResult Resolve([FromBody] string locator)
    {
        if (!Request.IsHttps || !config.GetValue<bool>("MobileWorkplace:Enabled") || locator is not { Length: 64 }
            || !locator.All(char.IsAsciiHexDigit) || !Guid.TryParse(config[$"MobileWorkplace:Sites:{locator}"], out var id))
            return NotFound();
        var nodes = network.Nodes();
        var site = nodes.SingleOrDefault(x => x.Id == id && x is { Kind: "local", Enabled: true });
        if (site == null || !nodes.Any(x => x.Id == site.ParentId && x is { Kind: "global", Enabled: true })
            || !Uri.TryCreate(site.PublicUrl, UriKind.Absolute, out var origin) || origin.Scheme != Uri.UriSchemeHttps
            || origin.HostNameType != UriHostNameType.Dns || origin.IsLoopback || !origin.IsDefaultPort
            || origin.AbsolutePath != "/" || origin.Query.Length + origin.UserInfo.Length + origin.Fragment.Length != 0)
            return NotFound();
        return Ok(new { localId = id, origin = origin.GetLeftPart(UriPartial.Authority) });
    }

    /// <summary>Returns no content for an active organization member; grants no workstation privileges.</summary>
    [HttpGet("{globalId:guid}/{localId:guid}"), RequireCurrentAccount, SkipTool]
    public IActionResult Check(Guid globalId, Guid localId)
    {
        if (!config.GetValue<bool>("MobileWorkplace:Enabled")) return NotFound();
        if (!config.GetValue<bool>("Node:RequireLiveAccountSession")) return StatusCode(503);
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) || actor == Guid.Empty)
            return Forbid();
        var nodes = network.Nodes();
        var global = nodes.SingleOrDefault(x => x.Id == globalId && x is { Kind: "global", Enabled: true });
        return global != null && nodes.Any(x => x.Id == localId && x.ParentId == globalId && x is { Kind: "local", Enabled: true })
            && (global.OwnerId == actor || global.Members?.Contains(actor) == true) ? NoContent() : Forbid();
    }
}
