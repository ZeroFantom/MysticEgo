using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace MysticEgo.Distributed;

/// <summary>Opt-in boundary for already authenticated device-only endpoints.
/// Does not grant topology permissions. Unknown or unavailable Auth never authorizes.</summary>
public static class LiveDeviceBoundary
{
    public const string ClientName="mysticego-live-device";

    public enum Decision { Skip, Reject, Validate }

    // Only classify already authenticated principals. Mixed or duplicate token-use
    // claims must not be interpreted as a different credential class.
    public static Decision Decide(ClaimsPrincipal user)
    {
        if(user.Identity?.IsAuthenticated!=true)return Decision.Skip;
        var kinds=user.FindAll("token_use").ToArray();
        if(kinds.Length==0)return Decision.Skip;
        if(kinds.Length!=1)return Decision.Reject;
        return kinds[0].Value switch
        {
            "device"=>Decision.Validate,
            "account" or "service"=>Decision.Skip,
            _=>Decision.Reject
        };
    }

    public static void UseLiveDeviceBoundary(this WebApplication app,string authUrl)
    {
        _=LiveAccountSession.Endpoint(authUrl);
        app.Use(async (context,next)=>
        {
            var decision=Decide(context.User);
            if(decision==Decision.Skip){await next(context);return;}
            var result=LiveSessionResult.Rejected;
            if(decision==Decision.Validate)
            {
                var ids=context.User.FindAll("identity_id").ToArray();
                var kinds=context.User.FindAll("identity_kind").ToArray();
                if(ids.Length==1&&kinds.Length==1&&Guid.TryParse(ids[0].Value,out var identity))
                    result=await CheckRequiredAsync(context,identity,kinds[0].Value,authUrl,context.RequestAborted);
            }
            if(result!=LiveSessionResult.Active)
            {
                context.Response.Headers.CacheControl="no-store";
                context.Response.StatusCode=result==LiveSessionResult.Rejected?
                    StatusCodes.Status401Unauthorized:StatusCodes.Status503ServiceUnavailable;
                return;
            }
            await next(context);
        });
    }
    public static async Task<LiveSessionResult> CheckAsync(HttpContext context,Guid expected,
        string kind,CancellationToken ct)
    {
        var config=context.RequestServices.GetRequiredService<IConfiguration>();
        if(!config.GetValue<bool>("Managed:RequireLiveDeviceValidation"))return LiveSessionResult.Active;
        return await CheckRequiredAsync(context,expected,kind,config["Node:AuthUrl"]??"",ct);
    }

    public static async Task<LiveSessionResult> CheckRequiredAsync(HttpContext context,Guid expected,
        string kind,string authUrl,CancellationToken ct)
    {
        var user=context.User;
        string? One(string type)
        {
            var values=user.FindAll(type).ToArray();
            return values.Length==1?values[0].Value:null;
        }
        if(user.Identity?.IsAuthenticated!=true||expected==Guid.Empty||
            kind is not ("agent" or "local" or "global" or "audit" or "orchestra")||
            One("token_use")!="device"||One("identity_id")!=expected.ToString("D")||
            One("identity_kind")!=kind||!user.IsInRole(kind))
            return LiveSessionResult.Rejected;
        var headers=context.Request.Headers.Authorization;
        try
        {
            using var client=context.RequestServices.GetRequiredService<IHttpClientFactory>().CreateClient(ClientName);
            var validator=new LiveDeviceValidation(client,authUrl);
            return await validator.CheckAsync(expected,kind,headers.Count==1?headers[0]:null,ct);
        }
        catch(InvalidOperationException){return LiveSessionResult.Unavailable;}
    }
}
