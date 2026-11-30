using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Api.Orchestra.Funding;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController,Route("api/v1"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class CreatorOverlayController(CreatorFundingPersistence storage,CreatorOverlayRegistry registry,IConfiguration config):ControllerBase
{
    private bool Enabled=>config.GetValue<bool>("CreatorFunding:Enabled")&&config.GetValue<bool>("CreatorFunding:OverlayEnabled");
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    [HttpPost("collective/creator-funding/goals/{goal:guid}/overlay"),Authorize(Policy="operator"),SkipTool,RequestSizeLimit(1024)]
    public async Task<IActionResult> Issue(Guid goal,CancellationToken ct)
    {
        if(Actor() is not Guid owner)return Forbid();
        if(!Enabled)return NotFound();
        if(!(await storage.List(owner,ct)).Any(x=>x.Id==goal))return NotFound();
        var grant=registry.Issue(owner,goal);
        return grant is null?StatusCode(429):Ok(grant);
    }
    [HttpPost("collective/creator-funding/overlay/revoke"),Authorize(Policy="operator"),SkipTool,RequestSizeLimit(1024)]
    public IActionResult Revoke()
    {
        if(Actor() is not Guid owner)return Forbid();
        registry.Revoke(owner);return NoContent();
    }
    [HttpGet("public/creator-overlay"),AllowAnonymous,SkipTool]
    public IActionResult Page()
    {
        if(!Enabled)return NotFound();
        var nonce=Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
        Response.Headers["Content-Security-Policy"]=$"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
        Response.Headers["X-Robots-Tag"]="noindex, nofollow";
        return Content(CreatorOverlayPage.Render(nonce),"text/html; charset=utf-8");
    }
    public sealed record ReadInput(string? Token);
    [HttpPost("public/creator-overlay/read"),AllowAnonymous,SkipTool,RequestSizeLimit(1024)]
    public async Task<IActionResult> Read(ReadInput input,CancellationToken ct)
    {
        if(!Enabled)return NotFound();
        var access=registry.Read(input.Token,out var throttled);
        if(access is null)return throttled?StatusCode(429):NotFound();
        var goal=(await storage.List(access.Owner,ct)).FirstOrDefault(g=>g.Id==access.Goal);
        if(goal is null||!Enabled||!registry.Current(input.Token,access))return NotFound();
        return Ok(new{goal.Title,goal.Target,goal.Raised});
    }
}
