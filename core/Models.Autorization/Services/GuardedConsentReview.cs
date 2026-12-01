using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Security;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

/// <summary>Trusted controller supplies current configured document versions after explicit
/// user review. This operation never approves a device grant or grants OS access.</summary>
public sealed class GuardedConsentReview(AuthDbContext db)
{
    private static readonly string[] Scopes=["avatar-desktop","browser-control","desktop-control","screen-capture",
        "recording","replay","peripherals","vendor-updates","game-control"];
    public async Task<bool> ApplyAsync(Guid owner,Guid session,string terms,string privacy,string license,string version,
        string[] enabled,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        AuthRecoveryMutationGuard.RequireClean(db);
        if(owner==Guid.Empty||session==Guid.Empty||operation==Guid.Empty||db.ChangeTracker.Entries().Any()||
            new[]{terms,privacy,license,version}.Any(x=>string.IsNullOrWhiteSpace(x)||x.Length>40)||
            enabled is null||enabled.Length>Scopes.Length||enabled.Distinct(StringComparer.Ordinal).Count()!=enabled.Length||
            enabled.Any(x=>!Scopes.Contains(x,StringComparer.Ordinal)))return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        var now=DateTime.UtcNow;
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct)||
            !await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking()).AnyAsync(x=>
                x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now&&x.User!.IsActive,ct))return false;
        if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery admission denied.");
        var acceptance=await db.AuditRegistrationAcceptances.SingleOrDefaultAsync(x=>x.UserId==owner,ct);
        if(acceptance is null)db.AuditRegistrationAcceptances.Add(new(){UserId=owner,TermsVersion=terms,PrivacyVersion=privacy,AcceptedUtc=now});
        else if(acceptance.TermsVersion!=terms||acceptance.PrivacyVersion!=privacy)
        {acceptance.TermsVersion=terms;acceptance.PrivacyVersion=privacy;acceptance.AcceptedUtc=now;}
        if(!await db.AccountLicenseAcceptances.AnyAsync(x=>x.UserId==owner&&x.Version==license,ct))
            db.AccountLicenseAcceptances.Add(new(){UserId=owner,Version=license,AcceptedUtc=now});
        var choices=await db.AccountFeatureConsents.Where(x=>x.UserId==owner).ToListAsync(ct);
        foreach(var scope in Scopes)
        {
            var row=choices.SingleOrDefault(x=>x.Scope==scope);
            var active=enabled.Contains(scope,StringComparer.Ordinal);
            if(row is null)db.AccountFeatureConsents.Add(new(){UserId=owner,Scope=scope,Enabled=active,PolicyVersion=version,UpdatedUtc=now});
            else{row.Enabled=active;row.PolicyVersion=version;row.UpdatedUtc=now;}
        }
        var grants=await db.AccountDeviceGrants.Where(x=>x.UserId==owner&&x.RevokedUtc==null).ToListAsync(ct);
        foreach(var grant in grants)if(!enabled.Contains(grant.Scope,StringComparer.Ordinal)||grant.PolicyVersion!=version)grant.RevokedUtc=now;
        guard.RecordCommittedMutation(db,operation,"consent-review",0);
        await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))throw new InvalidOperationException("Consent confirmation unresolved.");
        return true;
    }
}
