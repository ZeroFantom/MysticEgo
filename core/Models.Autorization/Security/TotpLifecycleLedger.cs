using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Security;

/// <summary>Internal factor retirement primitive, not a recovery or public authorization API.
/// Caller must enforce fresh authenticated principal, approved DarkIdentity policy, trusted
/// realm/clock and deployment readiness. Never call with a mere candidate/presence receipt.</summary>
public sealed class TotpLifecycleLedger(AuthDbContext db,IDataProtectionProvider protection,
    IPasswordHasher hasher,string realm)
{
    public Task<bool> RetireAsync(Guid owner,Guid session,Guid factor,string password,string? code,
        DateTimeOffset now,CancellationToken ct)=>
        RetireCoreAsync(owner,session,factor,password,code,now,null,Guid.Empty,ct);

    /// <summary>Internal guarded retirement, never password-only recovery. Requires the
    /// same upstream fresh principal and approved DarkIdentity policy as RetireAsync.</summary>
    public Task<bool> RetireGuardedAsync(Guid owner,Guid session,Guid factor,string password,string? code,
        DateTimeOffset now,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(guard);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(operation==Guid.Empty||db.ChangeTracker.Entries().Any())
            throw new InvalidOperationException("Fresh guarded MFA context and operation required.");
        return RetireCoreAsync(owner,session,factor,password,code,now,guard,operation,ct);
    }

    private async Task<bool> RetireCoreAsync(Guid owner,Guid session,Guid factor,string password,string? code,
        DateTimeOffset now,AuthRecoveryMutationGuard? guard,Guid operation,CancellationToken ct)
    {
        if(owner==Guid.Empty||session==Guid.Empty||factor==Guid.Empty||
           string.IsNullOrWhiteSpace(realm)||realm.Length>256||password is not {Length:>0 and <=1024})
            return false;
        var utc=now.UtcDateTime;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return false;
        if(guard is not null&&!await MfaSessionPolicy.Assured(db,db.RefreshTokens.Where(x=>x.UserId==owner&&
            x.SessionId==session&&x.ExpiresAt>utc&&x.User!.IsActive&&x.MfaFactorId==factor)).AnyAsync(ct))return false;
        // Share the budget by account, not by device/session; reserve before verifying secrets.
        var reserved=await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO mfa_lifecycle_windows ("UserId","ExpiresUtc","Attempts")
            SELECT {owner},{utc.AddMinutes(5)},{1}
            WHERE EXISTS (SELECT 1 FROM users WHERE "Id"={owner} AND "IsActive"={true})
              AND EXISTS (SELECT 1 FROM refresh_tokens WHERE "UserId"={owner} AND "SessionId"={session} AND "ExpiresAt">{utc})
              AND EXISTS (SELECT 1 FROM account_totp_factors WHERE "UserId"={owner} AND "FactorId"={factor} AND "Enabled"={true})
            ON CONFLICT ("UserId") DO UPDATE SET
                "ExpiresUtc"=CASE WHEN mfa_lifecycle_windows."ExpiresUtc"<={utc} THEN excluded."ExpiresUtc"
                    ELSE mfa_lifecycle_windows."ExpiresUtc" END,
                "Attempts"=CASE WHEN mfa_lifecycle_windows."ExpiresUtc"<={utc} THEN 1
                    ELSE mfa_lifecycle_windows."Attempts"+1 END
            WHERE mfa_lifecycle_windows."ExpiresUtc"<={utc} OR mfa_lifecycle_windows."Attempts"<5
            """,ct);
        if(reserved!=1)return false;
        var user=await db.Users.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==owner&&x.IsActive,ct);
        if(user is null||!hasher.Verify(password,user.PasswordHash)||
           !await new TotpFactorLedger(db,protection,realm).VerifyAndConsumeAsync(owner,code,now,ct,factor))
        {
            await tx.CommitAsync(ct);
            return false;
        }

        if(guard is not null&&!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        // The successful TOTP update holds the factor row until commit. Keep a tombstone
        // and erase the protected seed; ordinary enrollment cannot silently replace it.
        var changed=await db.Set<AccountTotpFactor>().Where(x=>x.UserId==owner&&x.FactorId==factor&&x.Enabled&&
            db.Users.Any(u=>u.Id==owner&&u.IsActive&&u.PasswordHash==user.PasswordHash)&&
            db.RefreshTokens.Any(t=>t.UserId==owner&&t.SessionId==session&&t.ExpiresAt>utc))
            .ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Enabled,false).SetProperty(x=>x.ProtectedSeed,""),ct);
        if(changed!=1)return false; // Roll back successful counter reservation too.
        // Account lock precedes all MFA state changes in the guarded paths.
        // Pending challenges are invalidated by the disabled factor and its original ID.
        var removed=await db.RefreshTokens.Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
        if(guard is not null)
        {
            await db.Set<MfaLoginChallenge>().Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
            await db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner&&!x.Consumed)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
            guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.TotpRetirement,removed);
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        if(guard is not null&&!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("MFA change committed; recovery confirmation unresolved.");
        return true;
    }
}
