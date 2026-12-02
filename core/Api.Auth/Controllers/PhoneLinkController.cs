using System.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Attributes;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;

namespace Api.Auth.Controllers;

[ApiController,Authorize,SkipPermission,Route("api/auth/external/phone"),EnableRateLimiting("external-link")]
[ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class PhoneLinkController(AuthDbContext db,IPasswordHasher passwords,IConfiguration config,PhoneVerification verification):BaseApiController
{
    public sealed record StartInput(string Number,string Password,bool Consent);
    public sealed record ConfirmInput(Guid ChallengeId,string Code,string Password);
    public sealed record UnlinkInput(string Password);
    private bool Origin()=>Uri.TryCreate(config["ExternalIdentity:ManagementOrigin"],UriKind.Absolute,out var uri)&&
        uri.Scheme=="https"&&uri.UserInfo.Length==0&&Request.Headers.Origin.Count==1&&
        Request.Headers.Origin.ToString()==uri.GetLeftPart(UriPartial.Authority);
    private async Task<(Guid User,Guid Session)?> Account(string? password,bool reauth,CancellationToken ct){
        if(User.Identity?.IsAuthenticated!=true||User.HasClaim("token_use","device")||CurrentUserId is not Guid user||user==Guid.Empty||
            !Guid.TryParse(User.FindFirst("mystic_session")?.Value,out var session)||session==Guid.Empty)return null;
        var hash=await db.RefreshTokens.AsNoTracking().Where(x=>x.UserId==user&&x.SessionId==session&&x.ExpiresAt>DateTime.UtcNow&&x.User!.IsActive)
            .Select(x=>x.User!.PasswordHash).SingleOrDefaultAsync(ct);
        if(hash is null||reauth&&(string.IsNullOrEmpty(password)||password.Length>512||!passwords.Verify(password,hash)))return null;
        return (user,session);
    }
    private IQueryable<ExternalIdentity> Linked(Guid user)=>db.ExternalIdentities.Where(x=>x.UserId==user&&x.Provider=="phone"&&x.Realm==PhoneVerification.Realm);
    [HttpGet]
    public async Task<IActionResult> Status(CancellationToken ct){
        var actor=await Account(null,false,ct);if(actor is null)return Unauthorized();
        var linked=await Linked(actor.Value.User).AsNoTracking().Select(x=>(DateTime?)x.LinkedUtc).SingleOrDefaultAsync(ct);
        return Ok(new {enabled=verification.Enabled,linked=linked.HasValue,linkedUtc=linked});
    }
    [HttpPost("start"),RequestSizeLimit(4096)]
    public async Task<IActionResult> Start(StartInput input,CancellationToken ct){
        if(!Origin())return StatusCode(403);
        if(!verification.Enabled)return NotFound();
        var actor=await Account(input.Password,true,ct);if(actor is null)return Unauthorized();
        if(!input.Consent||!PhoneVerification.NumberValid(input.Number))return BadRequest();
        if(await Linked(actor.Value.User).AnyAsync(ct))return Conflict();
        var result=await verification.Start(actor.Value.User,actor.Value.Session,input.Number,ct);
        return result is null?StatusCode(429,new{error="Verification unavailable. Check configuration or retry later."}):Ok(result);
    }
    [HttpPost("confirm"),RequestSizeLimit(4096)]
    public async Task<IActionResult> Confirm(ConfirmInput input,CancellationToken ct){
        if(!Origin())return StatusCode(403);
        if(!verification.Enabled)return NotFound();
        var actor=await Account(input.Password,true,ct);if(actor is null)return Unauthorized();
        // The provider must consume the exact user/session-bound challenge first.
        // Never accept the verified subject from the HTTP request.
        var subject=await verification.Confirm(actor.Value.User,actor.Value.Session,input.ChallengeId,input.Code,ct);
        if(subject is null)return BadRequest(new{error="Verification unsuccessful or expired"});
        if(HttpContext.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
            return await guarded.RunAsync(User,async (sp,guard,operation,token)=>
            {
                var result=await new GuardedVerifiedPhoneLink(sp.GetRequiredService<AuthDbContext>(),sp.GetRequiredService<IPasswordHasher>())
                    .LinkAsync(actor.Value.User,actor.Value.Session,input.ChallengeId,subject,input.Password,guard,token);
                return result==ExternalIdentityLinkResult.Unavailable?Conflict():NoContent();
            },ct);
        await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.Serializable,ct);
        if(await Account(input.Password,true,ct)!=actor)return Unauthorized();
        var result=await new ExternalIdentityStore(db).RecordVerifiedLink(actor.Value.User,new("phone",PhoneVerification.Realm,subject),ct);
        if(result==ExternalIdentityLinkResult.Unavailable)return Conflict();
        if(result==ExternalIdentityLinkResult.Linked){
            db.ExternalIdentityAudits.Add(new ExternalIdentityAudit{UserId=actor.Value.User,SessionId=actor.Value.Session,Provider="phone",Realm=PhoneVerification.Realm,Action="linked",OccurredUtc=DateTime.UtcNow});
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);return NoContent();
    }
    [HttpPost("unlink"),RequestSizeLimit(4096)]
    public async Task<IActionResult> Unlink(UnlinkInput input,CancellationToken ct){
        if(!Origin())return StatusCode(403);
        var actor=await Account(null,false,ct);if(actor is null)return Unauthorized();
        var subject=await Linked(actor.Value.User).AsNoTracking().Select(x=>x.Subject).SingleOrDefaultAsync(ct);
        if(subject is null)return NotFound();
        if(HttpContext.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
            return await guarded.RunAsync(User,async (sp,guard,operation,token)=>
            {
                var result=await new ExternalIdentityRevocation(sp.GetRequiredService<AuthDbContext>(),sp.GetRequiredService<IPasswordHasher>(),TimeProvider.System)
                    .UnlinkGuardedAsync(actor.Value.User,actor.Value.Session,new("phone",PhoneVerification.Realm,subject),input.Password,guard,operation,token);
                return result is null?Conflict():Ok(new {reauthenticate=true,revokedSessions=result.RevokedSessions});
            },ct);
        var result=await new ExternalIdentityRevocation(db,passwords,TimeProvider.System).Unlink(actor.Value.User,actor.Value.Session,new("phone",PhoneVerification.Realm,subject),input.Password,ct);
        return result is null?Conflict():Ok(new{reauthenticate=true,revokedSessions=result.RevokedSessions});
    }
}
