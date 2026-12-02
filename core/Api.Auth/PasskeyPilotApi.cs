using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Models.Autorization.Security;
using Models.Autorization.Data;
using Models.Autorization.Extensions;
using Models.Autorization.Services;

namespace Api.Auth;

/// <summary>Isolated loopback Development login only; no public enrollment or discovery.</summary>
public static class PasskeyPilotApi
{
    public sealed record BeginRequest(string Login);
    public sealed record CompleteRequest(Guid Challenge,JsonElement Assertion,string? Code);
    public sealed record RegisterBegin(string Password,string? Code);
    public sealed record RegisterComplete(Guid Challenge,string Password,JsonElement Attestation);
    public sealed record RevokeRequest(string CredentialHash,string Password,string? Code);
    public static bool Map(WebApplication app)
    {
        if(!app.Configuration.GetValue<bool>("Authorization:PasskeyPilot:Enabled"))return false;
        var realm=app.Configuration["Authorization:PasskeyPilot:Realm"]??"";
        var origin=app.Configuration["Authorization:PasskeyPilot:Origin"]??"";
        var accounts=(app.Configuration.GetSection("Authorization:PasskeyPilot:Accounts").Get<Guid[]>()??[]).ToHashSet();
        if(!app.Environment.IsDevelopment()||!app.Configuration.GetValue<bool>("Authorization:DataProtection:Enabled")||
            !DarkIdentityProof.ValidRealm(realm)||!PasskeyLedger.ValidOrigin(origin)||new Uri(origin).Host!="localhost"||
            accounts.Count is <1 or >20||accounts.Contains(Guid.Empty))
            throw new InvalidOperationException("Passkey HTTP pilot requires Development, protected key ring, localhost HTTPS origin and test accounts");
        static bool Local(HttpContext c)
        {
            c.Response.Headers.CacheControl="no-store";c.Response.Headers.Pragma="no-cache";
            return c.Connection.RemoteIpAddress is {} ip&&IPAddress.IsLoopback(ip)&&c.Request.Host.Host=="127.0.0.1"&&
                !c.Request.Headers.ContainsKey("Origin")&&!c.Request.Headers.ContainsKey("Forwarded")&&
                !c.Request.Headers.Keys.Any(k=>k.StartsWith("X-Forwarded-",StringComparison.OrdinalIgnoreCase)||
                    k.StartsWith("X-Original-",StringComparison.OrdinalIgnoreCase));
        }
        app.MapPost("/api/auth/passkey/login/begin",async (HttpContext c,BeginRequest request,AuthService auth,CancellationToken ct)=>
        {
            if(!Local(c))return (IResult)Results.NotFound();
            var ticket=await auth.BeginPasskeyLoginAsync(request.Login,realm,origin,accounts,DateTimeOffset.UtcNow,ct);
            if(ticket is null)return Results.Unauthorized();
            using var options=JsonDocument.Parse(ticket.OptionsJson);
            return Results.Ok(new{challenge=ticket.Id,options=options.RootElement.Clone(),expiresInSeconds=120});
        }).AllowAnonymous().RequireRateLimiting("auth-sensitive")
            .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(4096));
        app.MapPost("/api/auth/passkey/login/complete",async (HttpContext c,CompleteRequest request,
            AuthService auth,IDataProtectionProvider protection,CancellationToken ct)=>
        {
            if(!Local(c))return (IResult)Results.NotFound();
            if(request.Assertion.ValueKind!=JsonValueKind.Object||request.Code is not null&&
                (request.Code.Length!=6||!request.Code.All(char.IsAsciiDigit)))return Results.BadRequest();
            var result=await auth.CompletePasskeyLoginAsync(request.Challenge,request.Assertion.GetRawText(),request.Code,
                realm,origin,accounts,protection,DateTimeOffset.UtcNow,c.Connection.RemoteIpAddress?.ToString(),null,ct);
            return result is null?Results.Unauthorized():Results.Ok(result);
        }).AllowAnonymous().RequireRateLimiting("auth-sensitive")
            .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(73728));
        async Task<(Guid Owner,Guid Session)?> Account(HttpContext c,AuthDbContext db,CancellationToken ct)
        {
            if(c.User.HasClaim("token_use","device")||c.User.HasClaim("token_use","service")||
                c.User.GetUserId() is not Guid owner||!accounts.Contains(owner)||
                !Guid.TryParse(c.User.FindFirst("mystic_session")?.Value,out var sid)||
                !await AccountSessionState.IsActiveAsync(db,c.User,DateTime.UtcNow,ct))return null;
            return (owner,sid);
        }
        app.MapGet("/api/auth/passkey/manage/list",async (HttpContext c,AuthDbContext db,IPasswordHasher hasher,CancellationToken ct)=>
        {
            if(!Local(c))return (IResult)Results.NotFound();
            var account=await Account(c,db,ct);
            if(account is not {} a)return Results.Unauthorized();
            return Results.Ok(await new PasskeyLedger(db,hasher,realm,origin).ListAsync(a.Owner,ct));
        }).RequireAuthorization().RequireRateLimiting("auth-sensitive");
        app.MapPost("/api/auth/passkey/manage/begin",async (HttpContext c,RegisterBegin request,AuthDbContext db,
            IPasswordHasher hasher,IDataProtectionProvider protection,CancellationToken ct)=>
        {
            if(!Local(c))return (IResult)Results.NotFound();
            var account=await Account(c,db,ct);
            if(account is not {} a)return Results.Unauthorized();
            var ticket=await new PasskeyLedger(db,hasher,realm,origin).BeginAsync(a.Owner,a.Session,request.Password,true,
                DateTimeOffset.UtcNow,ct,protection,request.Code);
            if(ticket is null)return Results.Unauthorized();
            using var options=JsonDocument.Parse(ticket.OptionsJson);
            return Results.Ok(new{challenge=ticket.Id,options=options.RootElement.Clone(),expiresInSeconds=120});
        }).RequireAuthorization().RequireRateLimiting("auth-sensitive").WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(4096));
        app.MapPost("/api/auth/passkey/manage/complete",async (HttpContext c,RegisterComplete request,AuthDbContext db,
            IPasswordHasher hasher,CancellationToken ct)=>
        {
            if(!Local(c))return (IResult)Results.NotFound();
            var account=await Account(c,db,ct);
            if(account is not {} a)return Results.Unauthorized();
            if(request.Attestation.ValueKind!=JsonValueKind.Object)return Results.BadRequest();
            if(c.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
            {
                if(guarded.Realm!=realm)return Results.StatusCode(503);
                return await guarded.RunMinimalAsync(c.User,async (sp,guard,operation,token)=>
                    await new PasskeyLedger(sp.GetRequiredService<AuthDbContext>(),sp.GetRequiredService<IPasswordHasher>(),realm,origin)
                        .CompleteRegistrationGuardedAsync(a.Owner,a.Session,request.Challenge,request.Password,
                            request.Attestation.GetRawText(),DateTimeOffset.UtcNow,guard,token)
                        ?Results.NoContent():Results.Unauthorized(),ct);
            }
            return await new PasskeyLedger(db,hasher,realm,origin).CompleteAsync(a.Owner,a.Session,request.Challenge,
                request.Password,true,request.Attestation.GetRawText(),DateTimeOffset.UtcNow,ct)?Results.NoContent():Results.Unauthorized();
        }).RequireAuthorization().RequireRateLimiting("auth-sensitive").WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(73728));
        app.MapPost("/api/auth/passkey/manage/revoke",async (HttpContext c,RevokeRequest request,AuthDbContext db,
            IPasswordHasher hasher,IDataProtectionProvider protection,CancellationToken ct)=>
        {
            if(!Local(c))return (IResult)Results.NotFound();
            var account=await Account(c,db,ct);
            if(account is not {} a)return Results.Unauthorized();
            if(c.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
            {
                if(guarded.Realm!=realm)return Results.StatusCode(503);
                return await guarded.RunMinimalAsync(c.User,async (sp,guard,operation,token)=>
                    await new PasskeyLedger(sp.GetRequiredService<AuthDbContext>(),sp.GetRequiredService<IPasswordHasher>(),realm,origin)
                        .RevokeGuardedAsync(a.Owner,a.Session,request.Password,request.CredentialHash,
                            protection,request.Code,DateTimeOffset.UtcNow,guard,operation,token)
                        ?Results.NoContent():Results.Unauthorized(),ct);
            }
            return await new PasskeyLedger(db,hasher,realm,origin).RevokeAsync(a.Owner,a.Session,request.Password,
                request.CredentialHash,protection,request.Code,DateTimeOffset.UtcNow,ct)?Results.NoContent():Results.Unauthorized();
        }).RequireAuthorization().RequireRateLimiting("auth-sensitive").WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(4096));
        return true;
    }
}
