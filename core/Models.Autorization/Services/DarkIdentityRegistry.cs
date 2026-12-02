using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using System.Security.Cryptography;

namespace Models.Autorization.Services;

// Internal candidate registry. Do NOT use for login, recovery, step-up or authorization.
// Candidate-only pilot is gated in Auth. Trusted authority awaits bootstrap, attestation and recovery review.
public sealed class DarkIdentityRegistry(AuthDbContext db)
{
    public sealed record Ticket(Guid Id,string PayloadBase64,DateTime ExpiresUtc);
    public sealed record Candidate(Guid Id,string Kind,string Fingerprint,DateTime CreatedUtc,DateTime? RevokedUtc,string? Realm=null);
    private Task<bool> Active(Guid owner,Guid session,DateTime now,CancellationToken ct)
        => db.RefreshTokens.AnyAsync(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now&&x.User!.IsActive,ct);
    public Task<List<Candidate>> List(Guid owner,CancellationToken ct)
        =>db.DarkIdentityKeys.AsNoTracking().Where(x=>x.UserId==owner).OrderByDescending(x=>x.CreatedUtc).Take(100)
            .Select(x=>new Candidate(x.Id,x.Kind,x.Fingerprint,x.CreatedUtc,x.RevokedUtc,x.Realm)).ToListAsync(ct);
    private static byte[] Payload(DarkIdentityChallenge row)=>DarkIdentityProof.Payload(row.Realm,row.UserId,row.SessionId,row.Id,row.Kind,row.Fingerprint,row.Nonce,DateTime.SpecifyKind(row.ExpiresUtc,DateTimeKind.Utc),row.TargetMobileAgentId);
    public async Task<Ticket?> Begin(Guid owner,Guid session,string realm,string kind,string publicKey,DateTime now,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc||owner==Guid.Empty||session==Guid.Empty||!DarkIdentityProof.ValidRealm(realm)||kind!="mobile"||!DarkIdentityProof.CanonicalKey(publicKey,out var fingerprint)||!await Active(owner,session,now,ct))return null;
        await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
        await db.DarkIdentityChallenges.Where(x=>x.UserId==owner&&x.ExpiresUtc<=now&&x.Kind!=DarkIdentityProof.DeliveryKind).ExecuteDeleteAsync(ct);
        await db.DarkIdentityChallenges.Where(x=>x.UserId==owner&&x.Kind==DarkIdentityProof.DeliveryKind&&x.ExpiresUtc<=now.AddMinutes(-5)).ExecuteDeleteAsync(ct);
        if(await db.DarkIdentityKeys.CountAsync(x=>x.UserId==owner,ct)>=100||
           await db.DarkIdentityKeys.AnyAsync(x=>x.Fingerprint==fingerprint,ct)||
           await db.DarkIdentityChallenges.CountAsync(x=>x.UserId==owner&&x.ExpiresUtc>now,ct)>=10)return null;
        var row=new DarkIdentityChallenge{Id=Guid.NewGuid(),UserId=owner,SessionId=session,Realm=realm,Kind=kind,PublicKey=publicKey,Fingerprint=fingerprint,Nonce=Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant(),ExpiresUtc=now.AddMinutes(2)};
        db.DarkIdentityChallenges.Add(row);await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        return new(row.Id,Convert.ToBase64String(Payload(row)),row.ExpiresUtc);
    }
    public Task<Candidate?> Complete(Guid owner,Guid session,Guid id,string realm,string signature,DateTime now,CancellationToken ct)
        =>CompleteCore(owner,session,id,realm,signature,now,null,null,ct);
    public Task<Candidate?> CompleteGuardedAsync(Guid owner,Guid session,Guid id,string realm,string signature,
        string password,IPasswordHasher hasher,DateTime now,AuthRecoveryMutationGuard guard,CancellationToken ct)
    {
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(id==Guid.Empty||db.ChangeTracker.Entries().Any())throw new InvalidOperationException("Fresh candidate context required.");
        return CompleteCore(owner,session,id,realm,signature,now,guard,(password,hasher),ct);
    }
    private async Task<bool> GuardedAccount(Guid owner,Guid session,DateTime now,string password,IPasswordHasher hasher,CancellationToken ct)
    {
        if(string.IsNullOrEmpty(password)||password.Length>256||!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return false;
        var hash=await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking())
            .Where(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now&&x.User!.IsActive)
            .Select(x=>x.User!.PasswordHash).FirstOrDefaultAsync(ct);
        return hash is not null&&hasher.Verify(password,hash);
    }
    private async Task<Candidate?> CompleteCore(Guid owner,Guid session,Guid id,string realm,string signature,DateTime now,
        AuthRecoveryMutationGuard? guard,(string Password,IPasswordHasher Hasher)? proof,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc||!DarkIdentityProof.ValidRealm(realm)||!await Active(owner,session,now,ct))return null;
        await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
        if(guard is not null&&(proof is not {} p||!await GuardedAccount(owner,session,now,p.Password,p.Hasher,ct)))return null;
        var pending=db.DarkIdentityChallenges.Where(x=>x.Id==id&&x.Kind=="mobile"&&x.UserId==owner&&x.SessionId==session&&x.Realm==realm&&x.ExpiresUtc>now&&x.ConsumedUtc==null);
        var row=await pending.AsNoTracking().SingleOrDefaultAsync(ct);
        if(row is null||!DarkIdentityProof.Verify(row.PublicKey,Payload(row),signature))return null;
        if(await db.DarkIdentityKeys.CountAsync(x=>x.UserId==owner,ct)>=100||await db.DarkIdentityKeys.AnyAsync(x=>x.Fingerprint==row.Fingerprint,ct))return null;
        if(guard is not null&&!await guard.BeginAsync(id,ct))throw new InvalidOperationException("Recovery admission denied.");
        if(await pending.Where(x=>db.RefreshTokens.Any(t=>t.UserId==owner&&t.SessionId==session&&t.ExpiresAt>now&&t.User!.IsActive)).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.ConsumedUtc,now),ct)!=1)
        {
            if(guard is not null)throw new InvalidOperationException("Candidate changed during admission.");
            return null;
        }
        var key=new DarkIdentityKey{Id=Guid.NewGuid(),UserId=owner,Kind=row.Kind,Realm=row.Realm,Fingerprint=row.Fingerprint,PublicKey=row.PublicKey,CreatedUtc=now};
        db.DarkIdentityKeys.Add(key);
        guard?.RecordCommittedMutation(db,id,AuthRecoveryMutationGuard.CandidateEnrollment,0);
        await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        if(guard is not null&&!await guard.CompleteAsync(id,ct))
            throw new InvalidOperationException("Candidate enrollment confirmation unresolved.");
        return new(key.Id,key.Kind,key.Fingerprint,key.CreatedUtc,null,key.Realm);
    }
    // Presence receipt is a test result only, not an authentication grant or reusable capability.
    public sealed record PresenceReceipt(Guid ChallengeId,string Fingerprint,DateTime VerifiedUtc);
    public async Task<Ticket?> BeginPresence(Guid owner,Guid session,Guid keyId,string realm,DateTime now,CancellationToken ct,Guid? target=null)
    {
        if(now.Kind!=DateTimeKind.Utc||!DarkIdentityProof.ValidRealm(realm)||!await Active(owner,session,now,ct))return null;
        await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
        var key=await db.DarkIdentityKeys.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==keyId&&x.UserId==owner&&x.Kind=="mobile"&&x.Realm==realm&&x.RevokedUtc==null,ct);
        if(key is null||target.HasValue&&!await db.AccountMobileAgents.AnyAsync(a=>a.Id==target.Value&&a.UserId==owner&&a.RevokedUtc==null&&a.LastSeenUtc>now.AddSeconds(-35),ct))return null;
        await db.DarkIdentityChallenges.Where(x=>x.UserId==owner&&x.ExpiresUtc<=now&&x.Kind!=DarkIdentityProof.DeliveryKind).ExecuteDeleteAsync(ct);
        await db.DarkIdentityChallenges.Where(x=>x.UserId==owner&&x.Kind==DarkIdentityProof.DeliveryKind&&x.ExpiresUtc<=now.AddMinutes(-5)).ExecuteDeleteAsync(ct);
        if(await db.DarkIdentityChallenges.CountAsync(x=>x.UserId==owner&&x.ExpiresUtc>now,ct)>=10)return null;
        var row=new DarkIdentityChallenge{Id=Guid.NewGuid(),UserId=owner,SessionId=session,Realm=realm,Kind=target.HasValue?DarkIdentityProof.DeliveryKind:DarkIdentityProof.PresenceKind,TargetMobileAgentId=target,PublicKey=key.PublicKey,Fingerprint=key.Fingerprint,Nonce=Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant(),ExpiresUtc=now.AddMinutes(2)};
        db.DarkIdentityChallenges.Add(row);await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        return new(row.Id,Convert.ToBase64String(Payload(row)),row.ExpiresUtc);
    }
    public async Task<PresenceReceipt?> CompletePresence(Guid owner,Guid session,Guid id,string realm,string signature,DateTime now,CancellationToken ct,Guid? target=null)
    {
        if(now.Kind!=DateTimeKind.Utc||!DarkIdentityProof.ValidRealm(realm)||!await Active(owner,session,now,ct))return null;
        await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
        var kind=target.HasValue?DarkIdentityProof.DeliveryKind:DarkIdentityProof.PresenceKind;
        var pending=db.DarkIdentityChallenges.Where(x=>x.Id==id&&x.Kind==kind&&x.TargetMobileAgentId==target&&x.UserId==owner&&x.SessionId==session&&x.Realm==realm&&x.ExpiresUtc>now&&x.ConsumedUtc==null);
        var row=await pending.AsNoTracking().SingleOrDefaultAsync(ct);
        if(row is null||!DarkIdentityProof.Verify(row.PublicKey,Payload(row),signature))return null;
        if(await pending.Where(x=>db.DarkIdentityKeys.Any(k=>k.UserId==owner&&k.Kind=="mobile"&&k.Realm==realm&&k.Fingerprint==x.Fingerprint&&k.PublicKey==x.PublicKey&&k.RevokedUtc==null)&&
            db.RefreshTokens.Any(t=>t.UserId==owner&&t.SessionId==session&&t.ExpiresAt>now&&t.User!.IsActive)&&
            (!target.HasValue||db.AccountMobileAgents.Any(a=>(Guid?)a.Id==target&&a.UserId==owner&&a.RevokedUtc==null)))
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.ConsumedUtc,now),ct)!=1)return null;
        await tx.CommitAsync(ct);
        return new(row.Id,row.Fingerprint,now);
    }
    private IQueryable<DarkIdentityChallenge> Deliverable(Guid owner,Guid target,string realm,DateTime now)
        =>db.DarkIdentityChallenges.Where(x=>x.UserId==owner&&x.TargetMobileAgentId==target&&x.Realm==realm&&x.Kind==DarkIdentityProof.DeliveryKind&&x.ExpiresUtc>now&&x.ConsumedUtc==null&&
            db.AccountMobileAgents.Any(a=>a.Id==target&&a.UserId==owner&&a.RevokedUtc==null)&&
            db.RefreshTokens.Any(t=>t.UserId==owner&&t.SessionId==x.SessionId&&t.ExpiresAt>now&&t.User!.IsActive)&&
            db.DarkIdentityKeys.Any(k=>k.UserId==owner&&k.Realm==realm&&k.Kind=="mobile"&&k.Fingerprint==x.Fingerprint&&k.RevokedUtc==null));
    public sealed record Delivery(Guid Id,string Action,string PayloadBase64,Guid Owner,string Realm,DateTime Expires);
    public async Task<Delivery[]> PendingDelivery(Guid owner,Guid target,string realm,DateTime now,CancellationToken ct)
        =>(await Deliverable(owner,target,realm,now).AsNoTracking().OrderBy(x=>x.ExpiresUtc).Take(10).ToListAsync(ct))
            .Select(x=>new Delivery(x.Id,"darkidentity-presence",Convert.ToBase64String(Payload(x)),owner,realm,x.ExpiresUtc)).ToArray();
    public async Task<PresenceReceipt?> CompleteDelivery(Guid owner,Guid target,Guid id,string realm,string signature,DateTime now,CancellationToken ct)
    {
        var session=await Deliverable(owner,target,realm,now).Where(x=>x.Id==id).Select(x=>(Guid?)x.SessionId).SingleOrDefaultAsync(ct);
        return session.HasValue?await CompletePresence(owner,session.Value,id,realm,signature,now,ct,target):null;
    }
    public async Task<string?> DeliveryState(Guid owner,Guid session,Guid id,string realm,DateTime now,CancellationToken ct)
    {
        if(!await Active(owner,session,now,ct))return null;
        var row=await db.DarkIdentityChallenges.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==id&&x.UserId==owner&&x.SessionId==session&&x.Realm==realm&&x.Kind==DarkIdentityProof.DeliveryKind,ct);
        if(row is null||!row.TargetMobileAgentId.HasValue)return null;
        if(row.ConsumedUtc.HasValue)return "verified";
        if(row.ExpiresUtc<=now)return "expired";
        return await Deliverable(owner,row.TargetMobileAgentId.Value,realm,now).AnyAsync(x=>x.Id==id,ct)?"pending":"unavailable";
    }
    public async Task<bool> RevokeGuardedAsync(Guid owner,Guid session,Guid id,string realm,string password,
        IPasswordHasher hasher,DateTime now,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(id==Guid.Empty||operation==Guid.Empty||now.Kind!=DateTimeKind.Utc||!DarkIdentityProof.ValidRealm(realm)||
            db.ChangeTracker.Entries().Any())return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await GuardedAccount(owner,session,now,password,hasher,ct))return false;
        // Candidate route may never retire a trusted root or a foreign realm.
        var keys=db.DarkIdentityKeys.Where(x=>x.UserId==owner&&x.Id==id&&x.Kind=="mobile"&&x.Realm==realm&&x.RevokedUtc==null);
        if(!await keys.AnyAsync(ct))return false;
        if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery admission denied.");
        if(await keys.ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,now),ct)!=1)
            throw new InvalidOperationException("Candidate changed during revocation.");
        guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.CandidateRevocation,0);
        await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))throw new InvalidOperationException("Candidate revocation confirmation unresolved.");
        return true;
    }

    public async Task<bool> Revoke(Guid owner,Guid session,Guid id,DateTime now,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc||!await Active(owner,session,now,ct))return false;
        return await db.DarkIdentityKeys.Where(x=>x.UserId==owner&&x.Id==id&&x.RevokedUtc==null&&db.RefreshTokens.Any(t=>t.UserId==owner&&t.SessionId==session&&t.ExpiresAt>now&&t.User!.IsActive))
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,now),ct)==1;
    }
}
