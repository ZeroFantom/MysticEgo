using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Internal revocation-only pilot. The authenticated upstream supplies the owner
/// and session. No approval, OS consent, remote execution or new permission is granted.
/// Legacy writers must join the account lock before production activation.</summary>
public sealed class DeviceGrantRevocation(AuthDbContext db,string realm)
{
    private static bool ValidScope(string scope)=>scope is "avatar-desktop" or "browser-control" or
        "desktop-control" or "screen-capture" or "recording" or "replay" or "peripherals" or
        "vendor-updates" or "game-control";

    public Task<bool> RevokeDeviceGuardedAsync(Guid owner,Guid session,Guid device,Guid generation,string scope,
        DateTimeOffset now,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
    {
        if(device==Guid.Empty||generation==Guid.Empty)throw new ArgumentException("Exact device and grant generation required.");
        return RevokeAsync(owner,session,device,generation,scope,now,guard,operation,ct);
    }

    public Task<bool> WithdrawScopeGuardedAsync(Guid owner,Guid session,string scope,DateTimeOffset now,
        AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
        =>RevokeAsync(owner,session,null,null,scope,now,guard,operation,ct);

    private async Task<bool> RevokeAsync(Guid owner,Guid session,Guid? device,Guid? generation,string scope,
        DateTimeOffset now,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(guard);
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(!DarkIdentityProof.ValidRealm(realm)||owner==Guid.Empty||session==Guid.Empty||
            operation==Guid.Empty||!ValidScope(scope)||db.ChangeTracker.Entries().Any())
            throw new InvalidOperationException("Fresh guarded device grant context required.");
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct)||
            !await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking())
                .AnyAsync(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now.UtcDateTime&&x.User!.IsActive,ct))
            return false;
        var grants=db.AccountDeviceGrants.Where(x=>x.UserId==owner&&x.Scope==scope&&x.RevokedUtc==null);
        if(device.HasValue)grants=grants.Where(x=>x.DeviceId==device.Value&&x.GrantId==generation!.Value);
        var choices=db.AccountFeatureConsents.Where(x=>x.UserId==owner&&x.Scope==scope&&x.Enabled);
        if(!await grants.AnyAsync(ct)&&(device.HasValue||!await choices.AnyAsync(ct)))return false;
        if(!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        if(!device.HasValue)
            await choices.ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,false).SetProperty(x=>x.UpdatedUtc,now.UtcDateTime),ct);
        await grants.ExecuteUpdateAsync(q=>q.SetProperty(x=>x.RevokedUtc,(DateTime?)now.UtcDateTime),ct);
        guard.RecordCommittedMutation(db,operation,device.HasValue?AuthRecoveryMutationGuard.DeviceGrantRevoke:
            AuthRecoveryMutationGuard.DeviceScopeWithdraw,0);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Device consent revocation committed; recovery confirmation unresolved.");
        return true;
    }
}
