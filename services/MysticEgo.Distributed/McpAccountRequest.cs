using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace MysticEgo.Distributed;

/// <summary>Account-only MCP HTTP boundary. Existing endpoint-specific authorization
/// must succeed before execution and is rechecked with the live account session.
/// No additional tool or permission is introduced.</summary>
public static class McpAccountRequest
{
    public static async Task<IActionResult> RunAsync(HttpContext http,IConfiguration? config,
        Func<CancellationToken,Task<bool>> authorize,
        Func<CancellationToken,Task<IActionResult>> execute,CancellationToken ct)
    {
        if(config?.GetValue<bool>("Node:RequireLiveAccountSession")!=true)
            return await execute(ct);
        http.Response.Headers.CacheControl="no-store";
        if(LiveAccountBoundary.Decide(http.User,true,false)!=LiveAccountBoundary.Decision.Validate)
            return new UnauthorizedResult();
        Uri endpoint;
        try
        {
            var node=http.RequestServices.GetRequiredService<NodeOptions>();
            endpoint=LiveAccountSession.Endpoint(node.AuthUrl);
        }
        catch(InvalidOperationException){return new StatusCodeResult(503);}
        var headers=http.Request.Headers.Authorization;
        var authorization=headers.Count==1?headers[0]:null;
        using var client=http.RequestServices.GetRequiredService<IHttpClientFactory>().CreateClient("mysticego-live-session");
        var outcome=await McpLiveOperation.RunAsync(async token=>
        {
            var live=await LiveAccountSession.CheckAsync(client,endpoint,authorization,token);
            if(live!=LiveSessionResult.Active)return live;
            return await authorize(token)?LiveSessionResult.Active:LiveSessionResult.Rejected;
        },execute,TimeSpan.FromSeconds(5),ct);
        return outcome.Authorization==LiveSessionResult.Active&&outcome.Value is not null
            ?outcome.Value:new StatusCodeResult(outcome.Authorization==LiveSessionResult.Rejected?401:503);
    }
}
