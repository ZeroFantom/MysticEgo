using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Security;

/// <summary>Auth-only MFA factor verification and durable replay prevention.
/// Caller must establish the account/session/purpose and enforce rate limits before use.
/// No user-facing entry point or session issuance is provided by this ledger.</summary>
public sealed class TotpFactorLedger(AuthDbContext db,IDataProtectionProvider protection,string realm)
{
    private IDataProtector Protector(Guid userId,Guid factorId)
    {
        if(string.IsNullOrWhiteSpace(realm)||realm.Length>256||userId==Guid.Empty||factorId==Guid.Empty)
            throw new InvalidOperationException("Invalid TOTP protection context");
        return protection.CreateProtector("MysticEgo.Auth.Totp.v1",realm,userId.ToString("D"),factorId.ToString("D"));
    }

    // Intended for a future authenticated, confirmed enrollment transaction only.
    public string ProtectSeed(Guid userId,Guid factorId,ReadOnlySpan<byte> seed)
    {
        if(seed.Length!=Totp.SeedBytes)throw new ArgumentException("Invalid TOTP seed");
        var copy=seed.ToArray();
        try{return Convert.ToBase64String(Protector(userId,factorId).Protect(copy));}
        finally{CryptographicOperations.ZeroMemory(copy);}
    }

    public async Task<bool> VerifyAndConsumeAsync(Guid userId,string? code,DateTimeOffset now,CancellationToken ct,Guid? expectedFactorId=null)
    {
        if(userId==Guid.Empty||code is not {Length:6}||code.Any(c=>c is <'0' or >'9'))return false;
        var query=db.Set<AccountTotpFactor>().AsNoTracking()
            .Where(x=>x.UserId==userId&&x.Enabled&&db.Users.Any(u=>u.Id==userId&&u.IsActive));
        if(expectedFactorId is Guid expected)query=query.Where(x=>x.FactorId==expected);
        var factor=await query.SingleOrDefaultAsync(ct);
        if(factor is null||factor.ProtectedSeed is not {Length:>0 and <=2048})return false;
        byte[]? seed=null;
        long? counter;
        try
        {
            seed=Protector(userId,factor.FactorId).Unprotect(Convert.FromBase64String(factor.ProtectedSeed));
            counter=Totp.Match(seed,code,now);
        }
        catch(Exception ex) when(ex is CryptographicException or FormatException or ArgumentException or InvalidOperationException)
        {return false;}
        finally{if(seed is not null)CryptographicOperations.ZeroMemory(seed);}
        if(counter is not long value||value<=factor.LastCounter)return false;
        // Atomic compare-and-set on the same factor; replacement/disablement wins over stale reads.
        var changed=await db.Set<AccountTotpFactor>()
            .Where(x=>x.UserId==userId&&x.FactorId==factor.FactorId&&x.Enabled&&
                x.ProtectedSeed==factor.ProtectedSeed&&x.LastCounter<value&&
                db.Users.Any(u=>u.Id==userId&&u.IsActive))
            .ExecuteUpdateAsync(set=>set.SetProperty(x=>x.LastCounter,value),ct);
        return changed==1;
    }
}
