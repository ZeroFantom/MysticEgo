using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Api.Orchestra.Funding;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/creator-funding"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class CreatorFundingController(CreatorFundingPersistence storage,IConfiguration config):ControllerBase
{
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    private bool Enabled=>config.GetValue<bool>("CreatorFunding:Enabled");
    [HttpGet,SkipTool]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if(Actor() is not Guid owner)return Forbid();
        if(!Enabled)return NotFound();
        return Ok(await storage.List(owner,ct));
    }
    [HttpPost("goals"),SkipTool,RequestSizeLimit(2048)]
    public async Task<IActionResult> Create(CreatorGoal goal,CancellationToken ct)
    {
        if(Actor() is not Guid owner)return Forbid();
        if(!Enabled)return NotFound();
        return (await storage.AddGoal(owner,goal,ct)) switch{
            ImportResult.Added or ImportResult.Duplicate=>NoContent(),
            ImportResult.Conflict=>Conflict(),
            _=>BadRequest()
        };
    }
}
