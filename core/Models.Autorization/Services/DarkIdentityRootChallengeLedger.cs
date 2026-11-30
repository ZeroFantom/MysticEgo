using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Internal root recovery proof test, not permission to recover or change MFA.
/// Auth caller supplies trusted realm, clock, account and exact operation digest.
/// No DI, HTTP endpoint, login token or reusable proof receipt.</summary>
public sealed class DarkIdentityRootChallengeLedger(AuthDbContext db,string realm)
{
    public const string Protocol="mysticego.darkidentity.mfa-recovery-proof.v1";
    public sealed record Ticket(Guid Id,string PayloadBase64,DateTime ExpiresUtc);
    private static bool ValidDigest(string? digest)=>digest is {Length:64}&&
        digest.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    private bool Valid(Guid owner,Guid factor,string kind,string digest)=>owner!=Guid.Empty&&factor!=Guid.Empty&&
        DarkIdentityProof.ValidRealm(realm)&&(kind is "mobile" or "darkcard")&&ValidDigest(digest);

    private static byte[] Payload(DarkIdentityRootChallenge row)=>Encoding.UTF8.GetBytes(string.Join("\n",
        Protocol,row.Realm,row.UserId.ToString("D"),row.Id.ToString("D"),row.ProvisioningId.ToString("D"),
        row.Kind,row.Fingerprint,row.FactorId.ToString("D"),row.OperationDigest,row.Nonce,
        new DateTimeOffset(DateTime.SpecifyKind(row.ExpiresUtc,DateTimeKind.Utc)).ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture)));

    public async Task<Ticket?> BeginAsync(Guid owner,Guid factor,string kind,string operationDigest,DateTimeOffset now,CancellationToken ct)
    {
        if(!Valid(owner,factor,kind,operationDigest))return null;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return null;
        var ticket=await BeginLockedAsync(owner,factor,kind,operationDigest,now,ct);
        if(ticket is not null)await tx.CommitAsync(ct);
        return ticket;
    }

    // Only call inside the owning account lifecycle transaction.
    internal async Task<Ticket?> BeginLockedAsync(Guid owner,Guid factor,string kind,string operationDigest,DateTimeOffset now,CancellationToken ct)
    {
        if(db.Database.CurrentTransaction is null)throw new InvalidOperationException("Root challenge requires transaction");
        if(!Valid(owner,factor,kind,operationDigest)||
           !await db.Users.AnyAsync(x=>x.Id==owner&&x.IsActive,ct)||
           !await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==owner&&x.FactorId==factor,ct))return null;
        var root=await db.Set<DarkIdentityRootKey>().AsNoTracking()
            .SingleOrDefaultAsync(x=>x.UserId==owner&&x.Kind==kind&&x.Realm==realm&&x.RevokedUtc==null,ct);
        if(root is null||root.ProvisioningId==Guid.Empty||
            !DarkIdentityProof.CanonicalKey(root.PublicKey,out var fingerprint)||fingerprint!=root.Fingerprint)return null;
        var utc=now.UtcDateTime;
        var row=new DarkIdentityRootChallenge{UserId=owner,Id=Guid.NewGuid(),ProvisioningId=root.ProvisioningId,
            FactorId=factor,Realm=realm,Kind=kind,Fingerprint=root.Fingerprint,OperationDigest=operationDigest,
            Nonce=Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant(),
            ExpiresUtc=utc.AddMinutes(2),WindowEndsUtc=utc.AddMinutes(5)};
        var changed=await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO dark_identity_root_challenges ("UserId","Id","ProvisioningId","FactorId","Realm","Kind","Fingerprint",
                "OperationDigest","Nonce","ExpiresUtc","WindowEndsUtc","Attempts","Consumed")
            VALUES ({owner},{row.Id},{row.ProvisioningId},{factor},{realm},{kind},{row.Fingerprint},{operationDigest},
                {row.Nonce},{row.ExpiresUtc},{row.WindowEndsUtc},{0},{false})
            ON CONFLICT ("UserId") DO UPDATE SET
                "Id"=excluded."Id","ProvisioningId"=excluded."ProvisioningId","FactorId"=excluded."FactorId",
                "Realm"=excluded."Realm","Kind"=excluded."Kind","Fingerprint"=excluded."Fingerprint",
                "OperationDigest"=excluded."OperationDigest","Nonce"=excluded."Nonce","ExpiresUtc"=excluded."ExpiresUtc",
                "WindowEndsUtc"=excluded."WindowEndsUtc","Attempts"=0,"Consumed"={false}
            WHERE dark_identity_root_challenges."WindowEndsUtc"<={utc}
            """,ct);
        if(changed!=1)return null;
        return new(row.Id,Convert.ToBase64String(Payload(row)),row.ExpiresUtc);
    }

    // Test-only consumption. Do not use the boolean as a detached recovery authorization.
    // Future recovery must consume this proof and mutate the exact bound factor in one transaction.
    public async Task<bool> VerifyAndConsumeAsync(Guid owner,Guid factor,Guid id,string kind,string operationDigest,
        string? signature,DateTimeOffset now,CancellationToken ct)
    {
        if(id==Guid.Empty||!Valid(owner,factor,kind,operationDigest))return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return false;
        var result=await VerifyAndConsumeLockedAsync(owner,factor,id,kind,operationDigest,signature,now,ct);
        await tx.CommitAsync(ct);
        return result;
    }

    // Internal composed ceremony only. Caller owns the same account lock and transaction.
    // A false additional proof still consumes a matching attempt but not the challenge.
    internal async Task<bool> VerifyAndConsumeLockedAsync(Guid owner,Guid factor,Guid id,string kind,string operationDigest,
        string? signature,DateTimeOffset now,CancellationToken ct,bool additionalProofValid=true)
    {
        if(db.Database.CurrentTransaction is null)throw new InvalidOperationException("Root challenge requires transaction");
        if(id==Guid.Empty||!Valid(owner,factor,kind,operationDigest))return false;
        var utc=now.UtcDateTime;
        var pending=db.Set<DarkIdentityRootChallenge>().Where(x=>x.UserId==owner&&x.Id==id&&x.FactorId==factor&&
            x.Realm==realm&&x.Kind==kind&&x.OperationDigest==operationDigest&&x.ExpiresUtc>utc&&
            x.WindowEndsUtc>utc&&!x.Consumed&&x.Attempts<5);
        if(await pending.ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Attempts,x=>x.Attempts+1),ct)!=1)return false;
        var row=await db.Set<DarkIdentityRootChallenge>().AsNoTracking().SingleAsync(x=>x.Id==id,ct);
        var root=await db.Set<DarkIdentityRootKey>().AsNoTracking().SingleOrDefaultAsync(x=>
            x.UserId==owner&&x.Kind==kind&&x.Realm==realm&&x.ProvisioningId==row.ProvisioningId&&
            x.Fingerprint==row.Fingerprint&&x.RevokedUtc==null,ct);
        if(root is null||!DarkIdentityProof.CanonicalKey(root.PublicKey,out var fingerprint)||fingerprint!=row.Fingerprint||
            !await db.Users.AnyAsync(x=>x.Id==owner&&x.IsActive,ct)||
            !await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==owner&&x.FactorId==factor,ct)||
            !DarkIdentityProof.Verify(root.PublicKey,Payload(row),signature)||!additionalProofValid)
            return false;
        // The attempt reservation may have reached five, so do not reapply the pre-reservation budget.
        var consumed=await db.Set<DarkIdentityRootChallenge>().Where(x=>x.UserId==owner&&x.Id==id&&!x.Consumed&&
            db.Set<DarkIdentityRootKey>().Any(k=>k.UserId==owner&&k.Kind==kind&&k.Realm==realm&&
                k.ProvisioningId==row.ProvisioningId&&k.Fingerprint==row.Fingerprint&&k.PublicKey==root.PublicKey&&k.RevokedUtc==null)&&
            db.Set<AccountTotpFactor>().Any(f=>f.UserId==owner&&f.FactorId==factor))
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true),ct);
        return consumed==1;
    }
}
