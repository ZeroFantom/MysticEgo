using System.Net;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Extensions;
using Models.Autorization.Services;

namespace Api.Auth;

// Explicit loopback Development read-only pilot. No KYC start, evidence, entitlement or public API.
public static class KycStatusPilotApi
{
    public static bool Map(WebApplication app)
    {
        if(!app.Configuration.GetValue<bool>("Authorization:KycStatusPilot:Enabled"))return false;
        var accounts=(app.Configuration.GetSection("Authorization:KycStatusPilot:Accounts").Get<Guid[]>()??[]).ToHashSet();
        if(!app.Environment.IsDevelopment()||accounts.Count is <1 or >20||accounts.Contains(Guid.Empty))
            throw new InvalidOperationException("KYC status pilot requires Development and explicit test accounts");
        app.MapGet("/api/auth/kyc/status",async (HttpContext c,AuthDbContext db,CancellationToken ct)=>
        {
            c.Response.Headers.CacheControl="no-store";c.Response.Headers.Pragma="no-cache";
            if(c.Connection.RemoteIpAddress is not {} ip||!IPAddress.IsLoopback(ip)||c.Request.Host.Host!="127.0.0.1"||
                c.Request.Headers.ContainsKey("Origin")||c.Request.Headers.ContainsKey("Forwarded")||
                c.Request.Headers.Keys.Any(k=>k.StartsWith("X-Forwarded-",StringComparison.OrdinalIgnoreCase)||
                    k.StartsWith("X-Original-",StringComparison.OrdinalIgnoreCase)))
                return (IResult)Results.NotFound();
            if(c.Request.QueryString.HasValue)return Results.BadRequest();
            if(c.User.HasClaim("token_use","device")||c.User.HasClaim("token_use","service")||
                c.User.GetUserId() is not Guid owner||!accounts.Contains(owner)||
                !await AccountSessionState.IsActiveAsync(db,c.User,DateTime.UtcNow,ct))return Results.Unauthorized();
            var now=DateTime.UtcNow;
            var state=await db.Set<AccountKycState>().AsNoTracking().Where(s=>s.UserId==owner)
                .Select(s=>new{s.State,s.VerifiedUntilUtc,s.AttemptId}).SingleOrDefaultAsync(ct);
            var status=state?.State??KycLifecycleLedger.NotStarted;
            if(status==KycLifecycleLedger.Verified)
            {
                if(state!.VerifiedUntilUtc is not DateTime end||end<=now)status=KycLifecycleLedger.Expired;
                else
                {
                    var recorded=await db.Set<KycIdentityDecision>().AnyAsync(d=>d.UserId==owner&&d.AttemptId==state.AttemptId&&
                        d.DecidedUtc<=now&&d.ValidUntilUtc>now&&
                        db.Set<PersonAccountBinding>().Any(b=>b.UserId==owner&&b.PersonId==d.PersonId)&&
                        db.Set<KycProviderEvidence>().Any(e=>e.UserId==owner&&e.AttemptId==d.AttemptId&&
                            e.Version==d.EvidenceVersion&&e.Outcome==(int)KycProviderOutcome.Approved),ct);
                    status=recorded?"recorded-verified":KycLifecycleLedger.NeedsReview;
                }
            }
            if(status is not (KycLifecycleLedger.NotStarted or KycLifecycleLedger.Pending or KycLifecycleLedger.NeedsReview or
                "recorded-verified" or KycLifecycleLedger.Rejected or KycLifecycleLedger.Expired or KycLifecycleLedger.Revoked))
                status=KycLifecycleLedger.NeedsReview;
            // Deliberately never claim live verification or operation eligibility.
            return Results.Ok(new{state=status,verificationAvailable=false});
        }).RequireAuthorization().RequireRateLimiting("auth-sensitive");
        return true;
    }
}
