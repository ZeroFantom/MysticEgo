using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using System.Security.Cryptography;

namespace Models.Autorization.Services;

// Internal candidate registry. Do NOT use for login, recovery, step-up or authorization.
// Public enrollment awaits trusted bootstrap, hardware attestation and recovery review.
public sealed class DarkIdentityRegistry(AuthDbContext db)
{
    public sealed record Ticket(Guid Id,string PayloadBase64,DateTime ExpiresUtc);
    public sealed record Candidate(Guid Id,string Kind,string Fingerprint,DateTime CreatedUtc,DateTime? RevokedUtc);
    private Task<bool> Active(Guid owner,Guid session,DateTime now,CancellationToken ct)
        => db.RefreshTokens.AnyAsync(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now&&x.User!.IsActive,ct);
    public Task<List<Candidate>> List(Guid owner,CancellationToken ct)
        =>db.DarkIdentityKeys.AsNoTracking().Where(x=>x.UserId==owner).OrderByDescending(x=>x.CreatedUtc).Take(100)
            .Select(x=>new Candidate(x.Id,x.Kind,x.Fingerprint,x.CreatedUtc,x.RevokedUtc)).ToListAsync(ct);
    private static byte[] Payload(DarkIdentityChallenge row)=>DarkIdentityProof.Payload(row.Realm,row.UserId,row.SessionId,row.Id,row.Kind,row.Fingerprint,row.Nonce,DateTime.SpecifyKind(row.ExpiresUtc,DateTimeKind.Utc));
    public async Task<Ticket?> Begin(Guid owner,Guid session,string realm,string kind,string publicKey,DateTime now,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc||owner==Guid.Empty||session==Guid.Empty||!DarkIdentityProof.ValidRealm(realm)||!DarkIdentityProof.ValidKind(kind)||!DarkIdentityProof.CanonicalKey(publicKey,out var fingerprint)||!await Active(owner,session,now,ct))return null;
        await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
        await db.DarkIdentityChallenges.Where(x=>x.UserId==owner&&x.ExpiresUtc<=now).ExecuteDeleteAsync(ct);
        if(await db.DarkIdentityKeys.CountAsync(x=>x.UserId==owner,ct)>=100||
           await db.DarkIdentityKeys.AnyAsync(x=>x.UserId==owner&&x.Fingerprint==fingerprint,ct)||
           await db.DarkIdentityChallenges.CountAsync(x=>x.UserId==owner&&x.ExpiresUtc>now,ct)>=10)return null;
        var row=new DarkIdentityChallenge{Id=Guid.NewGuid(),UserId=owner,SessionId=session,Realm=realm,Kind=kind,PublicKey=publicKey,Fingerprint=fingerprint,Nonce=Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant(),ExpiresUtc=now.AddMinutes(2)};
        db.DarkIdentityChallenges.Add(row);await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        return new(row.Id,Convert.ToBase64String(Payload(row)),row.ExpiresUtc);
    }
    public async Task<Candidate?> Complete(Guid owner,Guid session,Guid id,string realm,string signature,DateTime now,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc||!DarkIdentityProof.ValidRealm(realm)||!await Active(owner,session,now,ct))return null;
        await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
        var pending=db.DarkIdentityChallenges.Where(x=>x.Id==id&&x.UserId==owner&&x.SessionId==session&&x.Realm==realm&&x.ExpiresUtc>now&&x.ConsumedUtc==null);
        var row=await pending.AsNoTracking().SingleOrDefaultAsync(ct);
        if(row is null||!DarkIdentityProof.Verify(row.PublicKey,Payload(row),signature))return null;
        if(await db.DarkIdentityKeys.CountAsync(x=>x.UserId==owner,ct)>=100||await db.DarkIdentityKeys.AnyAsync(x=>x.UserId==owner&&x.Fingerprint==row.Fingerprint,ct))return null;
        if(await pending.Where(x=>db.RefreshTokens.Any(t=>t.UserId==owner&&t.SessionId==session&&t.ExpiresAt>now&&t.User!.IsActive)).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.ConsumedUtc,now),ct)!=1)return null;
        var key=new DarkIdentityKey{Id=Guid.NewGuid(),UserId=owner,Kind=row.Kind,Fingerprint=row.Fingerprint,PublicKey=row.PublicKey,CreatedUtc=now};
        db.DarkIdentityKeys.Add(key);await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        return new(key.Id,key.Kind,key.Fingerprint,key.CreatedUtc,null);
    }
    public async Task<bool> Revoke(Guid owner,Guid session,Guid id,DateTime now,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc||!await Active(owner,session,now,ct))return false;
        return await db.DarkIdentityKeys.Where(x=>x.UserId==owner&&x.Id==id&&x.RevokedUtc==null&&db.RefreshTokens.Any(t=>t.UserId==owner&&t.SessionId==session&&t.ExpiresAt>now&&t.User!.IsActive))
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,now),ct)==1;
    }
}
