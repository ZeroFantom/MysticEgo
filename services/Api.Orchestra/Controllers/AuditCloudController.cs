using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Api.Orchestra.Funding;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController, Authorize(Policy="operator"), RequireCurrentAccount, Route("api/v1/audit/cloud")]
[ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class AuditCloudController(AuditCloud cloud,NodeOptions options,IHttpClientFactory clients):ControllerBase
{
    [HttpGet,SkipTool]
    public Task<IActionResult> Status(CancellationToken ct) => WithAccount(async id=>Ok(await cloud.Status(id,ct)),ct);

    [HttpPost("bind"),SkipTool]
    public Task<IActionResult> Bind(CancellationToken ct) => WithAccount(async id=>Ok(new {url=await cloud.Bind(id,ct)}),ct);

    [HttpPost("unbind"),SkipTool]
    public Task<IActionResult> Unbind(CancellationToken ct) => WithAccount(async id=>{
        await cloud.Unbind(id,ct);
        return NoContent();
    },ct);

    [HttpPost("checkout"),SkipTool,RequestSizeLimit(1024)]
    public Task<IActionResult> Checkout(VoiceOffer quote,CancellationToken ct) =>
        WithAccount(async id=>Ok(new {url=await cloud.Checkout(id,quote,ct)}),ct);

    [HttpPost("verify"),SkipTool]
    public Task<IActionResult> Verify(CancellationToken ct) => WithAccount(async id=>Ok(await cloud.Verify(id,ct)),ct);

    public sealed record Speech(Guid MessageId);

    [HttpPost("speech"),SkipTool,RequestSizeLimit(1024)]
    public Task<IActionResult> Speak(Speech request,CancellationToken ct) =>
        WithAccount(async id=>File(await cloud.Speak(id,request.MessageId,ct),"audio/mpeg"),ct);

    private async Task<IActionResult> WithAccount(Func<Guid,Task<IActionResult>> action,CancellationToken ct)
    {
        Response.Headers.CacheControl="no-store";
        if(Request.Headers.ContainsKey(ParentAuthorization.Header)||
            LiveAccountBoundary.Decide(User,true,false)!=LiveAccountBoundary.Decision.Validate||
            !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)||id==Guid.Empty)
            return Forbid();
        if(LiveAccountSession.TrustedEndpoint(options.AuthUrl) is not { } endpoint)return StatusCode(503);
        using var client=clients.CreateClient(LiveDeviceBoundary.ClientName);
        var auth=Request.Headers.Authorization;
        var active=await LiveAccountSession.CheckAsync(client,endpoint,auth.Count==1?auth[0]:null,ct);
        if(active!=LiveSessionResult.Active)return StatusCode(active==LiveSessionResult.Rejected?401:503);
        try{return await action(id);}
        catch(NodeApiException error){return StatusCode(error.StatusCode,new {error=error.Message});}
        catch(Exception ex) when(ex is TBankGatewayException or HttpRequestException or TaskCanceledException)
        {return StatusCode(503,new {error="Сервис временно недоступен. Проверьте состояние перед повторной попыткой."});}
    }
}
