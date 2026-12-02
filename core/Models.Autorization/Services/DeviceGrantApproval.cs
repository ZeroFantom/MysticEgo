using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Internal explicit approval pilot. Trusted upstream must verify local consent,
/// authenticated owner/session, device binding and current document versions. This record
/// alone does not authorize local execution. Never expose as a generic MCP grant operation.</summary>
public sealed class DeviceGrantApproval(AuthDbContext db,string realm)
{
    public sealed record Policy(string Terms,string Privacy,string License,string Version);

    public async Task<bool> ApproveGuardedAsync(Guid owner,Guid session,Guid device,Guid generation,
        string scope,Policy policy,DateTimeOffset now,AuthRecoveryMutationGuard guard,Guid operation,
        CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(guard);
        ArgumentNullException.ThrowIfNull(policy);
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(!DarkIdentityProof.ValidRealm(realm)||owner==Guid.Empty||session==Guid.Empty||device==Guid.Empty||
            generation==Guid.Empty||operation==Guid.Empty||db.ChangeTracker.Entries().Any()||
            scope is not ("avatar-desktop" or "browser-control" or "desktop-control" or "screen-capture" or
                "recording" or "replay" or "peripherals" or "vendor-updates" or "game-control")||
            new[]{policy.Terms,policy.Privacy,policy.License,policy.Version}.Any(x=>string.IsNullOrWhiteSpace(x)||x.Length>40))
            throw new InvalidOperationException("Fresh guarded device approval context required.");
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct)||
            !await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking())
                .AnyAsync(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now.UtcDateTime&&x.User!.IsActive,ct))
            return false;
        if(!await db.AuditRegistrationAcceptances.AnyAsync(x=>x.UserId==owner&&x.TermsVersion==policy.Terms&&x.PrivacyVersion==policy.Privacy,ct)||
            !await db.AccountLicenseAcceptances.AnyAsync(x=>x.UserId==owner&&x.Version==policy.License,ct)||
            !await db.AccountFeatureConsents.AnyAsync(x=>x.UserId==owner&&x.Scope==scope&&x.Enabled&&x.PolicyVersion==policy.Version,ct))
            return false;
        var history=db.Set<AccountDeviceGrantHistory>();
        if(await history.AnyAsync(x=>x.GrantId==generation,ct)||
            await db.AccountDeviceGrants.AnyAsync(x=>x.GrantId==generation,ct))return false;
        var current=await db.AccountDeviceGrants.SingleOrDefaultAsync(x=>x.UserId==owner&&x.DeviceId==device&&x.Scope==scope,ct);
        if(!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        // Preserve the generation of any existing legacy row before overwriting it.
        if(current is not null)
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO account_device_grant_history ("GrantId") VALUES ({current.GrantId})
                ON CONFLICT ("GrantId") DO NOTHING
                """,ct);
        history.Add(new AccountDeviceGrantHistory{GrantId=generation});
        if(current is null)
            db.AccountDeviceGrants.Add(new AccountDeviceGrant{UserId=owner,DeviceId=device,GrantId=generation,
                Scope=scope,PolicyVersion=policy.Version,GrantedUtc=now.UtcDateTime});
        else
        {
            current.GrantId=generation;current.PolicyVersion=policy.Version;
            current.GrantedUtc=now.UtcDateTime;current.RevokedUtc=null;
        }
        guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.DeviceGrantApprove,0);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Device approval committed; recovery confirmation unresolved.");
        return true;
    }
}
