using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Internal MFA recovery pilot; no public endpoint or DI. Caller must enforce
/// hardware provenance, owner authorization and protected setup delivery. No login grant.
/// A root proof and a confirmed new TOTP are committed together with factor replacement.</summary>
public sealed class DarkIdentityMfaRecoveryLedger(AuthDbContext db,IDataProtectionProvider protection,string realm)
{
    public sealed record Setup(Guid ChallengeId,Guid NewFactorId,string PayloadBase64,string SecretBase64,DateTime ExpiresUtc);
    private static string Hash(string value)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();
    private static string Digest(Guid newFactor,string protectedSeed,string credentialFingerprint)
        =>Hash("mysticego.darkidentity.replace-totp.v1\n"+newFactor.ToString("D")+"\n"+Hash(protectedSeed)+"\n"+credentialFingerprint);

    public async Task<Setup?> BeginAsync(Guid owner,Guid oldFactor,string kind,DateTimeOffset now,CancellationToken ct)
    {
        if(owner==Guid.Empty||oldFactor==Guid.Empty||!DarkIdentityProof.ValidRealm(realm)||
            kind is not ("mobile" or "darkcard"))return null;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return null;
        var user=await db.Users.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==owner&&x.IsActive,ct);
        if(user is null)return null;
        var newFactor=Guid.NewGuid();
        var seed=Totp.NewSeed();
        try
        {
            var protectedSeed=new TotpFactorLedger(db,protection,realm).ProtectSeed(owner,newFactor,seed);
            var fingerprint=Hash(user.PasswordHash);
            var ticket=await new DarkIdentityRootChallengeLedger(db,realm).BeginLockedAsync(owner,oldFactor,kind,
                Digest(newFactor,protectedSeed,fingerprint),now,ct);
            if(ticket is null)return null;
            await db.Set<DarkIdentityMfaRecovery>().Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
            db.Set<DarkIdentityMfaRecovery>().Add(new DarkIdentityMfaRecovery{UserId=owner,ChallengeId=ticket.Id,
                OldFactorId=oldFactor,NewFactorId=newFactor,ProtectedSeed=protectedSeed,
                CredentialFingerprint=fingerprint,ExpiresUtc=ticket.ExpiresUtc});
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            // Trusted test harness only; never log or expose before a protected user ceremony.
            return new(ticket.Id,newFactor,ticket.PayloadBase64,Convert.ToBase64String(seed),ticket.ExpiresUtc);
        }
        finally{CryptographicOperations.ZeroMemory(seed);}
    }

    public async Task<bool> CompleteAsync(Guid owner,Guid oldFactor,Guid challenge,Guid newFactor,string kind,
        string? signature,string? code,DateTimeOffset now,CancellationToken ct)
    {
        if(owner==Guid.Empty||oldFactor==Guid.Empty||newFactor==Guid.Empty||newFactor==oldFactor||
           challenge==Guid.Empty||!DarkIdentityProof.ValidRealm(realm)||kind is not ("mobile" or "darkcard"))return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return false;
        var pending=await db.Set<DarkIdentityMfaRecovery>().AsNoTracking().SingleOrDefaultAsync(x=>
            x.UserId==owner&&x.ChallengeId==challenge&&x.OldFactorId==oldFactor&&x.NewFactorId==newFactor&&
            x.ExpiresUtc>now.UtcDateTime,ct);
        if(pending is null)return false;
        var user=await db.Users.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==owner&&x.IsActive,ct);
        long? counter=null;
        if(user is not null&&Hash(user.PasswordHash)==pending.CredentialFingerprint&&
           pending.ProtectedSeed is {Length:>0 and <=2048})
        {
            byte[]? seed=null;
            try
            {
                seed=protection.CreateProtector("MysticEgo.Auth.Totp.v1",realm,owner.ToString("D"),newFactor.ToString("D"))
                    .Unprotect(Convert.FromBase64String(pending.ProtectedSeed));
                counter=Totp.Match(seed,code,now);
            }
            catch(Exception ex) when(ex is CryptographicException or FormatException or ArgumentException or InvalidOperationException){}
            finally{if(seed is not null)CryptographicOperations.ZeroMemory(seed);}
        }
        var verified=await new DarkIdentityRootChallengeLedger(db,realm).VerifyAndConsumeLockedAsync(owner,oldFactor,
            challenge,kind,Digest(newFactor,pending.ProtectedSeed,pending.CredentialFingerprint),signature,now,ct,counter.HasValue);
        if(!verified){await tx.CommitAsync(ct);return false;}
        if(counter is not long value)return false;
        var changed=await db.Set<AccountTotpFactor>().Where(x=>x.UserId==owner&&x.FactorId==oldFactor)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.FactorId,newFactor).SetProperty(x=>x.ProtectedSeed,pending.ProtectedSeed)
                .SetProperty(x=>x.LastCounter,value).SetProperty(x=>x.Enabled,true),ct);
        if(changed!=1)return false;
        await db.Set<DarkIdentityMfaRecovery>().Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
        await db.Set<MfaLoginChallenge>().Where(x=>x.UserId==owner&&!x.Consumed)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true),ct);
        await db.Set<TotpEnrollment>().Where(x=>x.UserId==owner&&!x.Consumed)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.ProtectedSeed,""),ct);
        await db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner&&!x.Consumed)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
        await db.RefreshTokens.Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
        await tx.CommitAsync(ct);
        return true;
    }
}
