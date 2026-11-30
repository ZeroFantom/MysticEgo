using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Api.Orchestra.Funding;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/creator-funding/orders"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class PaymentOrdersController(PaymentOrderPersistence storage,IConfiguration config):ControllerBase
{
    [HttpGet,SkipTool]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if(User.Identity?.IsAuthenticated!=true||User.HasClaim("token_use","device")||
           !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var owner)||owner==Guid.Empty)return Forbid();
        if(!config.GetValue<bool>("CreatorFunding:Enabled")||!config.GetValue<bool>("PaymentOrders:Enabled"))return NotFound();
        return Ok((await storage.List(owner,ct)).Select(x=>new{x.Order.Id,x.Order.Description,x.Order.Amount,x.Order.Test,x.Order.GoalId,x.Verified,bound=x.PaymentId.HasValue}));
    }
}
