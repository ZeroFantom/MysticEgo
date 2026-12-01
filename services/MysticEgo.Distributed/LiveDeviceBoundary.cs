using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace MysticEgo.Distributed;

/// <summary>Opt-in boundary for already authenticated device-only endpoints.
/// Does not grant topology permissions. Unknown or unavailable Auth never authorizes.</summary>
public static class LiveDeviceBoundary
{
    public const string ClientName="mysticego-live-device";
    public static async Task<LiveSessionResult> CheckAsync(HttpContext context,Guid expected,
        string kind,CancellationToken ct)
    {
        var config=context.RequestServices.GetRequiredService<IConfiguration>();
        if(!config.GetValue<bool>("Managed:RequireLiveDeviceValidation"))return LiveSessionResult.Active;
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
            var validator=new LiveDeviceValidation(client,config["Node:AuthUrl"]??"");
            return await validator.CheckAsync(expected,kind,headers.Count==1?headers[0]:null,ct);
        }
        catch(InvalidOperationException){return LiveSessionResult.Unavailable;}
    }
}
