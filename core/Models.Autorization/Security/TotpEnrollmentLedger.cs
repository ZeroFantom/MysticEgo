using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Security;

/// <summary>Internal enrollment pilot. The Auth caller must supply a verified account/session,
/// trusted realm, server clock, and enforce DarkIdentity policy before calling. No public API.
/// Does not replace or recover an existing factor.</summary>
public sealed class TotpEnrollmentLedger(AuthDbContext db,IDataProtectionProvider protection,
    IPasswordHasher hasher,string realm)
{
    public sealed record Setup(Guid FactorId,string SecretBase32,DateTime ExpiresUtc);
    private bool Valid(Guid owner,Guid session,string password)=>
        owner!=Guid.Empty&&session!=Guid.Empty&&!string.IsNullOrWhiteSpace(realm)&&realm.Length<=256&&
        password is {Length:>0 and <=1024};
    private IQueryable<RefreshToken> Active(Guid owner,Guid session,DateTime now)=>
        db.RefreshTokens.Where(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now&&x.User!.IsActive);
    private static string Fingerprint(string hash)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(hash)));
    private IDataProtector SeedProtector(Guid owner,Guid factor)=>
        protection.CreateProtector("MysticEgo.Auth.Totp.v1",realm,owner.ToString("D"),factor.ToString("D"));
    private static string Base32(ReadOnlySpan<byte> bytes)
    {
        const string alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        var text=new StringBuilder(32);
        var buffer=0;var bits=0;
        foreach(var b in bytes)
        {
            buffer=(buffer<<8)|b;bits+=8;
            while(bits>=5){bits-=5;text.Append(alphabet[(buffer>>bits)&31]);}
            buffer&=(1<<bits)-1;
        }
        if(bits>0)text.Append(alphabet[(buffer<<(5-bits))&31]);
        return text.ToString();
    }

    public async Task<Setup?> BeginAsync(Guid owner,Guid session,string password,DateTimeOffset now,CancellationToken ct)
    {
        if(!Valid(owner,session,password))return null;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct)||!await Active(owner,session,now.UtcDateTime).AnyAsync(ct))return null;
        var user=await db.Users.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==owner&&x.IsActive,ct);
        if(user is null||!hasher.Verify(password,user.PasswordHash))return null;
        var factor=Guid.NewGuid();
        var seed=Totp.NewSeed();
        try
        {
            var protectedSeed=new TotpFactorLedger(db,protection,realm).ProtectSeed(owner,factor,seed);
            var fingerprint=Fingerprint(user.PasswordHash);
            var expires=now.UtcDateTime.AddMinutes(5);
            // An unexpired row cannot be overwritten by a second device or reset after exhausting attempts.
            var changed=await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO totp_enrollments ("UserId","SessionId","FactorId","Realm","ProtectedSeed","CredentialFingerprint","ExpiresUtc","Attempts","Consumed")
                SELECT {owner},{session},{factor},{realm},{protectedSeed},{fingerprint},{expires},{0},{false}
                WHERE EXISTS (SELECT 1 FROM users WHERE "Id"={owner} AND "IsActive"={true} AND "PasswordHash"={user.PasswordHash})
                  AND EXISTS (SELECT 1 FROM refresh_tokens WHERE "UserId"={owner} AND "SessionId"={session} AND "ExpiresAt">{now.UtcDateTime})
                  AND NOT EXISTS (SELECT 1 FROM account_totp_factors WHERE "UserId"={owner})
                ON CONFLICT ("UserId") DO UPDATE SET
                    "SessionId"=excluded."SessionId","FactorId"=excluded."FactorId","Realm"=excluded."Realm",
                    "ProtectedSeed"=excluded."ProtectedSeed","CredentialFingerprint"=excluded."CredentialFingerprint",
                    "ExpiresUtc"=excluded."ExpiresUtc","Attempts"=0,"Consumed"={false}
                WHERE totp_enrollments."ExpiresUtc"<={now.UtcDateTime}
                """,ct);
            if(changed!=1)return null;
            await tx.CommitAsync(ct);
            return new(factor,Base32(seed),expires);
        }
        finally{CryptographicOperations.ZeroMemory(seed);}
    }

    public Task<bool> ConfirmAsync(Guid owner,Guid session,Guid factor,string password,string? code,
        DateTimeOffset now,CancellationToken ct)=>
        ConfirmCoreAsync(owner,session,factor,password,code,now,null,Guid.Empty,ct);

    /// <summary>Internal guarded pilot; same upstream principal, DarkIdentity and clock
    /// requirements as ConfirmAsync. No public registration or recovery authority.</summary>
    public Task<bool> ConfirmGuardedAsync(Guid owner,Guid session,Guid factor,string password,string? code,
        DateTimeOffset now,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(guard);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(operation==Guid.Empty||db.ChangeTracker.Entries().Any())
            throw new InvalidOperationException("Fresh guarded MFA context and operation required.");
        return ConfirmCoreAsync(owner,session,factor,password,code,now,guard,operation,ct);
    }

    private async Task<bool> ConfirmCoreAsync(Guid owner,Guid session,Guid factor,string password,string? code,
        DateTimeOffset now,AuthRecoveryMutationGuard? guard,Guid operation,CancellationToken ct)
    {
        if(!Valid(owner,session,password)||factor==Guid.Empty)return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return false;
        if(guard is not null&&!await MfaSessionPolicy.Assured(db,Active(owner,session,now.UtcDateTime)).AnyAsync(ct))
            return false;
        var pending=db.Set<TotpEnrollment>().Where(x=>x.UserId==owner&&x.SessionId==session&&x.FactorId==factor&&
            x.Realm==realm&&x.ExpiresUtc>now.UtcDateTime&&!x.Consumed&&x.Attempts<5);
        var reserved=await pending.Where(x=>db.RefreshTokens.Any(t=>t.UserId==owner&&t.SessionId==session&&t.ExpiresAt>now.UtcDateTime&&t.User!.IsActive))
            .ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Attempts,x=>x.Attempts+1),ct);
        if(reserved!=1)return false;
        var row=await db.Set<TotpEnrollment>().AsNoTracking().SingleAsync(x=>x.UserId==owner,ct);
        var user=await db.Users.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==owner&&x.IsActive,ct);
        long? counter=null;
        if(user is not null&&Fingerprint(user.PasswordHash)==row.CredentialFingerprint&&
           hasher.Verify(password,user.PasswordHash)&&row.ProtectedSeed is {Length:>0 and <=2048})
        {
            byte[]? seed=null;
            try
            {
                seed=SeedProtector(owner,factor).Unprotect(Convert.FromBase64String(row.ProtectedSeed));
                counter=Totp.Match(seed,code,now);
            }
            catch(Exception ex) when(ex is CryptographicException or FormatException or ArgumentException or InvalidOperationException){}
            finally{if(seed is not null)CryptographicOperations.ZeroMemory(seed);}
        }
        if(counter is not long value||user is null||
            !await Active(owner,session,now.UtcDateTime).AnyAsync(ct)||
            await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==owner,ct))
        {
            await tx.CommitAsync(ct);
            return false;
        }
        if(guard is not null&&!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        // Insert only if the session and credential are still valid. No replacement even of a disabled factor.
        var inserted=await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO account_totp_factors ("UserId","FactorId","ProtectedSeed","LastCounter","Enabled")
            SELECT {owner},{factor},{row.ProtectedSeed},{value},{true}
            WHERE EXISTS (SELECT 1 FROM users WHERE "Id"={owner} AND "IsActive"={true} AND "PasswordHash"={user.PasswordHash})
              AND EXISTS (SELECT 1 FROM refresh_tokens WHERE "UserId"={owner} AND "SessionId"={session} AND "ExpiresAt">{now.UtcDateTime})
            ON CONFLICT ("UserId") DO NOTHING
            """,ct);
        if(inserted!=1)
        {
            if(guard is not null)throw new InvalidOperationException("Guarded factor activation did not commit.");
            await tx.CommitAsync(ct);return false;
        }
        var consumed=await db.Set<TotpEnrollment>().Where(x=>x.UserId==owner&&x.FactorId==factor&&!x.Consumed)
            .ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.ProtectedSeed,""),ct);
        if(consumed!=1)return false;
        await db.Set<MfaLoginChallenge>().Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
        var removed=await db.RefreshTokens.Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
        if(guard is not null)
        {
            await db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner&&!x.Consumed)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
            guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.TotpActivation,removed);
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        if(guard is not null&&!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("MFA change committed; recovery confirmation unresolved.");
        return true;
    }
}
