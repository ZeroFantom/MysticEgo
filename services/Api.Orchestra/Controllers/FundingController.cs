using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Api.Orchestra.Funding;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController,Authorize,Route("api/v1/funding"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class FundingController(FundingPersistence storage,DevelopmentTeam team,IConfiguration configuration):ControllerBase
{
    private bool Enabled=>configuration.GetValue<bool>("Funding:Enabled");
    private IActionResult? Guard()=>!team.IsOwner(User)?Forbid():!Enabled?NotFound():null;
    [HttpGet,SkipTool]
    public async Task<IActionResult> Read(CancellationToken ct)
    {
        if(Guard() is {} denied)return denied;
        return Ok(await storage.Read(ct));
    }
    [HttpPost("receipts"),SkipTool,RequestSizeLimit(4096)]
    public async Task<IActionResult> Receipt(FundingReceipt row,CancellationToken ct)
    {
        if(Guard() is {} denied)return denied;
        return Result(await storage.Import(row,ct));
    }
    [HttpPost("refunds"),SkipTool,RequestSizeLimit(4096)]
    public async Task<IActionResult> Refund(FundingRefund row,CancellationToken ct)
    {
        if(Guard() is {} denied)return denied;
        return Result(await storage.Import(row,ct));
    }
    [HttpPost("allocations"),SkipTool,RequestSizeLimit(2048)]
    public async Task<IActionResult> Allocate(FundingAllocation row,CancellationToken ct)
    {
        if(Guard() is {} denied)return denied;
        return Result(await storage.Allocate(row,ct));
    }
    private IActionResult Result(ImportResult result)=>result switch
    {
        ImportResult.Added or ImportResult.Duplicate=>Ok(new{status=result.ToString()}),
        ImportResult.Conflict or ImportResult.InsufficientFunds=>Conflict(new{status=result.ToString()}),
        _=>BadRequest(new{status=result.ToString()})
    };
}
