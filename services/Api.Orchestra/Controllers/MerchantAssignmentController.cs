using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Api.Orchestra.Funding;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/creator-funding/merchants"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class MerchantAssignmentController(MerchantAssignmentStore storage,PaymentVaultStorage vault,DevelopmentTeam team,IConfiguration config):ControllerBase
{
    private bool Enabled=>config.GetValue<bool>("CreatorFunding:Enabled")&&config.GetValue<bool>("PaymentOrders:Enabled")&&config.GetValue<bool>("MerchantAssignments:Enabled");
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    [HttpGet,SkipTool]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if(Actor() is not Guid owner)return Forbid();
        if(!Enabled)return NotFound();
        return Ok((await storage.List(owner,ct)).Select(x=>new{x.ShopId,x.Test,x.Revoked,verified=false}));
    }
    [HttpGet("vault-status"),SkipTool]
    public async Task<IActionResult> VaultStatus(CancellationToken ct)
    {
        if(Actor() is not Guid owner)return Forbid();
        if(!Enabled||!config.GetValue<bool>("PaymentVault:StatusEnabled"))return NotFound();
        var result=new List<object>();
        foreach(var x in (await storage.List(owner,ct)).Where(x=>!x.Revoked))
        {
            var status=await vault.Status(new PaymentSecretScope(owner,x.ShopId,x.Test),ct);
            result.Add(new{x.ShopId,x.Test,stored=status.Stored});
        }
        return Ok(result);
    }
    public sealed record AssignInput(Guid Owner,string ShopId,bool Test);
    [HttpPost("/api/v1/funding/merchants/assign"),SkipTool,RequestSizeLimit(2048)]
    public async Task<IActionResult> Assign(AssignInput input,CancellationToken ct)
    {
        if(!team.IsOwner(User))return Forbid();
        if(!Enabled)return NotFound();
        // Pilot assignment only; live collection must never depend on this record alone.
        return Result(await storage.Assign(new(input.Owner,input.ShopId,input.Test,false),ct));
    }
    [HttpPost("/api/v1/funding/merchants/revoke"),SkipTool,RequestSizeLimit(2048)]
    public async Task<IActionResult> Revoke(AssignInput input,CancellationToken ct)
    {
        if(!team.IsOwner(User))return Forbid();
        if(!Enabled)return NotFound();
        return Result(await storage.Revoke(input.Owner,input.ShopId,input.Test,ct));
    }
    private IActionResult Result(ImportResult result)=>result switch{
        ImportResult.Added or ImportResult.Duplicate=>Ok(new{status=result.ToString()}),
        ImportResult.Conflict=>Conflict(),
        _=>BadRequest()
    };
}
