using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController,Authorize(Policy="operator"),Route("api/v1/orchestra/identity-operations")]
public sealed class IdentityOperationsController(IConfiguration config,IWebHostEnvironment environment,DevelopmentTeam team):ControllerBase
{
    [HttpGet("status"),SkipTool,ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
    public Task<IActionResult> Status(CancellationToken ct)=>Read(false,ct);
    [HttpGet("metrics"),SkipTool,ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
    public Task<IActionResult> Metrics(CancellationToken ct)=>Read(true,ct);

    private async Task<IActionResult> Read(bool metrics,CancellationToken ct)
    {
        Response.Headers.CacheControl="no-store";
        if(!config.GetValue<bool>("IdentityOperations:Enabled")||!environment.IsDevelopment()||
            !BrowserMfaPilot.Available(HttpContext,config["BrowserSession:Origin"],true))return NotFound();
        if(Request.QueryString.HasValue)return BadRequest();
        if(Request.Headers["X-Mystic-Browser"].ToString()!="1"||
            (Request.Headers.ContainsKey("Origin")&&!BrowserSessionGateway.OriginAllowed(config["BrowserSession:Origin"],
                Request.Headers.Origin.ToString(),Request.Host.Value))||
            (Request.Headers.ContainsKey("Sec-Fetch-Site")&&Request.Headers["Sec-Fetch-Site"].ToString()!="same-origin"))return Forbid();
        if(!Guid.TryParse(config["DevelopmentTeam:OwnerId"],out var owner)||owner==Guid.Empty||
            !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var actual)||actual!=owner||
            User.HasClaim("token_use","device")||User.HasClaim("token_use","service")||
            !team.IsOwner(User))return Forbid();
        var client=HttpContext.RequestServices.GetService<IdentityOperationsClient>();
        if(client is null)return StatusCode(503);
        var header=Request.Headers.Authorization;
        if(header.Count!=1)return Unauthorized();
        var live=await client.CheckAccountAsync(header[0],ct);
        if(live!=LiveSessionResult.Active)return StatusCode(live==LiveSessionResult.Rejected?401:503);
        object? snapshot=metrics?await client.ReadMetricsAsync(ct):await client.ReadAsync(ct);
        if(snapshot is null)return StatusCode(503);
        live=await client.CheckAccountAsync(header[0],ct);
        if(live!=LiveSessionResult.Active)return StatusCode(live==LiveSessionResult.Rejected?401:503);
        return Ok(snapshot);
    }
}
