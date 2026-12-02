using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Attributes;
using Models.Autorization.Data;
using Models.Autorization.Security;
using Models.Autorization.Services;

namespace Api.Auth.Controllers;

[ApiController,Authorize,SkipPermission,Route("api/auth/dark-identity")]
[EnableRateLimiting("auth-sensitive"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class DarkIdentityController(AuthDbContext db,DarkIdentityRegistry registry,IPasswordHasher passwords,IConfiguration configuration):BaseApiController
{
    public sealed record BeginInput(string PublicKey,string Password);
    public sealed record PresenceInput(Guid KeyId,string Password,Guid? TargetId=null);
    public sealed record DeliveryStatusInput(Guid Id);
    public sealed record CompleteInput(Guid Id,string Signature,string Password);
    public sealed record RevokeInput(Guid Id,string Password);
    // Explicit isolated pilot. A client-supplied kind, role, realm or attestation is never accepted.
    public static bool PilotAllowed(IConfiguration config,Guid owner)
        => owner!=Guid.Empty&&config.GetValue<bool>("DarkIdentity:CandidateEnrollmentEnabled")&&
           DarkIdentityProof.ValidRealm(config["DarkIdentity:Realm"])&&ValidOrigin(config["DarkIdentity:ManagementOrigin"])&&
           (config.GetSection("DarkIdentity:PilotAccounts").Get<string[]>()??[]).Any(x=>Guid.TryParse(x,out var id)&&id==owner);
    public static bool ValidOrigin(string? origin)=>Uri.TryCreate(origin,UriKind.Absolute,out var uri)&&uri.Scheme=="https"&&
        uri.UserInfo.Length==0&&uri.GetLeftPart(UriPartial.Authority)==origin;
    private bool ManagementOrigin()=>Request.Headers.Origin.Count==1&&ValidOrigin(configuration["DarkIdentity:ManagementOrigin"])&&
        string.Equals(Request.Headers.Origin.ToString(),configuration["DarkIdentity:ManagementOrigin"],StringComparison.Ordinal);
    private async Task<(Guid Owner,Guid Session)?> Account(CancellationToken ct,string? password=null,bool reauthenticate=false)
    {
        if(CurrentUserId is not Guid owner||!Guid.TryParse(User.FindFirst("mystic_session")?.Value,out var session)||User.HasClaim("token_use","device"))return null;
        var hash=await db.RefreshTokens.AsNoTracking().Where(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>DateTime.UtcNow&&x.User!.IsActive)
            .Select(x=>x.User!.PasswordHash).SingleOrDefaultAsync(ct);
        if(hash is null||reauthenticate&&(string.IsNullOrEmpty(password)||password.Length>256||!passwords.Verify(password,hash)))return null;
        return (owner,session);
    }
    [HttpGet]
    public async Task<IActionResult> Status(CancellationToken ct)
    {
        var account=await Account(ct);if(account is not {} a)return Unauthorized();
        var enabled=PilotAllowed(configuration,a.Owner);
        var now=DateTime.UtcNow;
        var devices=enabled?await db.AccountMobileAgents.AsNoTracking().Where(x=>x.UserId==a.Owner&&x.RevokedUtc==null).OrderByDescending(x=>x.LastSeenUtc).Take(40).Select(x=>new{x.Id,x.Name,ready=x.LastSeenUtc>now.AddSeconds(-35)}).ToListAsync(ct):null;
        return Ok(new {enrollmentEnabled=enabled,presenceTestEnabled=enabled,loginEnabled=false,recoveryEnabled=false,authorityEnabled=false,
            pilotOwner=enabled?(Guid?)a.Owner:null,pilotRealm=enabled?configuration["DarkIdentity:Realm"]:null,managementOrigin=ValidOrigin(configuration["DarkIdentity:ManagementOrigin"])?configuration["DarkIdentity:ManagementOrigin"]:null,deliveryDevices=devices,keys=await registry.List(a.Owner,ct)});
    }
    [HttpPost("begin"),EnableRateLimiting("dark-identity-pilot"),RequestSizeLimit(4096)]
    public async Task<IActionResult> Begin(BeginInput input,CancellationToken ct)
    {
        if(CurrentUserId is not Guid owner||!PilotAllowed(configuration,owner))return NotFound();
        if(!ManagementOrigin())return Forbid();
        var account=await Account(ct,input.Password,true);if(account is not {} a)return Unauthorized();
        var ticket=await registry.Begin(a.Owner,a.Session,configuration["DarkIdentity:Realm"]!,"mobile",input.PublicKey,DateTime.UtcNow,ct);
        return ticket is null?Conflict():Ok(ticket);
    }
    [HttpPost("complete"),EnableRateLimiting("dark-identity-pilot"),RequestSizeLimit(4096)]
    public async Task<IActionResult> Complete(CompleteInput input,CancellationToken ct)
    {
        if(CurrentUserId is not Guid owner||!PilotAllowed(configuration,owner))return NotFound();
        if(!ManagementOrigin())return Forbid();
        var account=await Account(ct,input.Password,true);if(account is not {} a)return Unauthorized();
        if(HttpContext.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
        {
            if(guarded.Realm!=configuration["DarkIdentity:Realm"])return StatusCode(503);
            return await guarded.RunAsync(User,async (sp,guard,operation,token)=>
            {
                var key=await new DarkIdentityRegistry(sp.GetRequiredService<AuthDbContext>()).CompleteGuardedAsync(
                    a.Owner,a.Session,input.Id,guarded.Realm,input.Signature,input.Password,
                    sp.GetRequiredService<IPasswordHasher>(),DateTime.UtcNow,guard,token);
                return key is null?Conflict():Ok(key);
            },ct);
        }
        var key=await registry.Complete(a.Owner,a.Session,input.Id,configuration["DarkIdentity:Realm"]!,input.Signature,DateTime.UtcNow,ct);
        return key is null?Conflict():Ok(key);
    }
    [HttpPost("presence/begin"),EnableRateLimiting("dark-identity-pilot"),RequestSizeLimit(2048)]
    public async Task<IActionResult> BeginPresence(PresenceInput input,CancellationToken ct)
    {
        if(CurrentUserId is not Guid owner||!PilotAllowed(configuration,owner))return NotFound();
        if(!ManagementOrigin())return Forbid();
        var account=await Account(ct,input.Password,true);if(account is not {} a)return Unauthorized();
        var ticket=await registry.BeginPresence(a.Owner,a.Session,input.KeyId,configuration["DarkIdentity:Realm"]!,DateTime.UtcNow,ct,input.TargetId);
        if(ticket is null)return Conflict();
        if(input.TargetId.HasValue)return Ok(new {ticket.Id,ticket.ExpiresUtc,delivery=true});
        return Ok(ticket);
    }
    [HttpPost("presence/status"),RequestSizeLimit(1024)]
    public async Task<IActionResult> DeliveryStatus(DeliveryStatusInput input,CancellationToken ct)
    {
        if(CurrentUserId is not Guid owner||!PilotAllowed(configuration,owner))return NotFound();
        if(!ManagementOrigin())return Forbid();
        var account=await Account(ct);if(account is not {} a)return Unauthorized();
        var state=await registry.DeliveryState(a.Owner,a.Session,input.Id,configuration["DarkIdentity:Realm"]!,DateTime.UtcNow,ct);
        return state is null?NotFound():Ok(new {input.Id,state,authorityGranted=false});
    }
    [HttpPost("presence/complete"),EnableRateLimiting("dark-identity-pilot"),RequestSizeLimit(4096)]
    public async Task<IActionResult> CompletePresence(CompleteInput input,CancellationToken ct)
    {
        if(CurrentUserId is not Guid owner||!PilotAllowed(configuration,owner))return NotFound();
        if(!ManagementOrigin())return Forbid();
        var account=await Account(ct,input.Password,true);if(account is not {} a)return Unauthorized();
        var result=await registry.CompletePresence(a.Owner,a.Session,input.Id,configuration["DarkIdentity:Realm"]!,input.Signature,DateTime.UtcNow,ct);
        return result is null?Conflict():Ok(new {result.ChallengeId,result.Fingerprint,result.VerifiedUtc,authorityGranted=false});
    }
    [HttpPost("revoke"),EnableRateLimiting("dark-identity-pilot"),RequestSizeLimit(2048)]
    public async Task<IActionResult> Revoke(RevokeInput input,CancellationToken ct)
    {
        // Revocation remains available if new enrollment is disabled, with trusted origin and password.
        if(!ManagementOrigin())return Forbid();
        var account=await Account(ct,input.Password,true);if(account is not {} a)return Unauthorized();
        if(HttpContext.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
        {
            if(guarded.Realm!=configuration["DarkIdentity:Realm"])return StatusCode(503);
            return await guarded.RunAsync(User,async (sp,guard,operation,token)=>
                await new DarkIdentityRegistry(sp.GetRequiredService<AuthDbContext>()).RevokeGuardedAsync(
                    a.Owner,a.Session,input.Id,guarded.Realm,input.Password,sp.GetRequiredService<IPasswordHasher>(),
                    DateTime.UtcNow,guard,operation,token)?NoContent():NotFound(),ct);
        }
        return await registry.Revoke(a.Owner,a.Session,input.Id,DateTime.UtcNow,ct)?NoContent():NotFound();
    }
}
