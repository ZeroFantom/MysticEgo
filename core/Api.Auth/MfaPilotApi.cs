using System.Net;
using Microsoft.AspNetCore.DataProtection;
using Models.Autorization.Services;

namespace Api.Auth;

/// <summary>Explicitly local development-only MFA HTTP contract. No enrollment or recovery authority.</summary>
public static class MfaPilotApi
{
    public sealed record BeginRequest(string Login,string Password);
    public sealed record CompleteRequest(string Challenge,string Code);

    public static bool Map(WebApplication app)
    {
        if(!app.Configuration.GetValue<bool>("Authorization:MfaPilot:Enabled"))return false;
        if(!app.Environment.IsDevelopment()||!app.Configuration.GetValue<bool>("Authorization:DataProtection:Enabled"))
            throw new InvalidOperationException("MFA HTTP pilot requires Development and protected key storage");
        var realm=app.Configuration["Authorization:MfaPilot:Realm"]??"";
        var entries=app.Configuration.GetSection("Authorization:MfaPilot:Accounts").Get<Guid[]>()??[];
        var accounts=entries.ToHashSet();
        if(string.IsNullOrWhiteSpace(realm)||realm.Length>256||accounts.Count is <1 or >20||accounts.Contains(Guid.Empty))
            throw new InvalidOperationException("MFA pilot requires a fixed realm and explicit test account allowlist");
        static bool Local(HttpContext ctx)
        {
            // Local harness only. Do not mount behind a public proxy; reject forwarded/browser requests.
            ctx.Response.Headers.CacheControl="no-store";
            ctx.Response.Headers.Pragma="no-cache";
            return ctx.Connection.RemoteIpAddress is { } ip&&IPAddress.IsLoopback(ip)&&
                (string.Equals(ctx.Request.Host.Host,"localhost",StringComparison.OrdinalIgnoreCase)||
                 ctx.Request.Host.Host=="127.0.0.1"||ctx.Request.Host.Host=="[::1]")&&
                !ctx.Request.Headers.ContainsKey("Origin")&&!ctx.Request.Headers.ContainsKey("Forwarded")&&
                !ctx.Request.Headers.Keys.Any(k=>k.StartsWith("X-Forwarded-",StringComparison.OrdinalIgnoreCase))&&
                !ctx.Request.Headers.Keys.Any(k=>k.StartsWith("X-Original-",StringComparison.OrdinalIgnoreCase));
        }
        app.MapPost("/api/auth/mfa/login/begin",async (HttpContext ctx,BeginRequest request,AuthService auth,CancellationToken ct)=>
        {
            if(!Local(ctx))return (IResult)Results.NotFound();
            var challenge=await auth.BeginMfaLoginAsync(request.Login,request.Password,realm,DateTimeOffset.UtcNow,ct,accounts);
            return challenge is null?Results.Unauthorized():Results.Ok(new{challenge,expiresInSeconds=300});
        }).AllowAnonymous().RequireRateLimiting("auth-sensitive")
            .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(4096));
        app.MapPost("/api/auth/mfa/login/complete",async (HttpContext ctx,CompleteRequest request,
            AuthService auth,IDataProtectionProvider protection,CancellationToken ct)=>
        {
            if(!Local(ctx))return (IResult)Results.NotFound();
            var result=await auth.CompleteMfaLoginAsync(request.Challenge,request.Code,realm,protection,DateTimeOffset.UtcNow,
                ctx.Connection.RemoteIpAddress?.ToString(),ctx.Request.Headers.UserAgent.ToString(),ct,accounts);
            return result is null?Results.Unauthorized():Results.Ok(result);
        }).AllowAnonymous().RequireRateLimiting("auth-sensitive")
            .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(4096));
        return true;
    }
}
