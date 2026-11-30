using System.Security.Claims;
using System.Net;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Local;

// The operator must place this Local instance on the intended network, with direct ingress only.
// IP subnet membership is a pilot network attestation, not proof of physical location or radio association.
[ApiController,Authorize(Policy="operator"),Route("api/v1/nearby/proof"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class NearbyProofController(IConfiguration config):ControllerBase
{
    [HttpPost,SkipTool,RequestSizeLimit(1024)]
    public IActionResult Issue(){
        if(!config.GetValue<bool>("NearbyGateway:Enabled"))return NotFound();
        if(User.Identity?.IsAuthenticated!=true||User.HasClaim("token_use","device")||
           !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var actor)||actor==Guid.Empty)return Forbid();
        // Reject proxied requests; deploy behind a firewall, not a public reverse proxy.
        if(!Request.IsHttps||Request.Headers.ContainsKey("Forwarded")||Request.Headers.ContainsKey("X-Forwarded-For")||
           Request.Headers.ContainsKey("X-Real-IP")||HttpContext.Connection.RemoteIpAddress is not { } remote||
           IPAddress.IsLoopback(remote))return Forbid();
        if(remote.IsIPv4MappedToIPv6)remote=remote.MapToIPv4();
        if(!System.Net.IPNetwork.TryParse(config["NearbyGateway:Subnet"],out var subnet)||!subnet.Contains(remote))return Forbid();
        if(!Guid.TryParse(config["NearbyGateway:RoomId"],out var room)||room==Guid.Empty||
           !NearbyProof.ValidKey(config["NearbyGateway:Key"]))return StatusCode(503);
        return Ok(NearbyProof.Issue(room,actor,DateTimeOffset.UtcNow,config["NearbyGateway:Key"]!));
    }
}
