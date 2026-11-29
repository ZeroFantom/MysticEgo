using System.Data;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

// Internal-only foundation. No DI registration, HTTP/MCP route, mail handling or recovery grant.
// A future trusted caller must derive operator/session from authenticated claims, independently
// verify evidence and require fresh reauthentication. The explicit reviewer allowlist is not a role grant.
public sealed class DarkIdentityRecoveryReviewLedger(AuthDbContext db,IReadOnlySet<Guid> reviewers)
{
    private IQueryable<RefreshToken> Authorized(Guid actor,Guid session,Guid owner,DateTime now)
        =>db.RefreshTokens.Where(t=>actor!=owner&&t.UserId==actor&&t.SessionId==session&&t.ExpiresAt>now&&t.User!.IsActive&&
            db.UserRoles.Any(r=>r.UserId==actor&&r.Role.Code=="system.developer"));
    private bool ValidActor(Guid actor,Guid session,Guid owner,DateTime now)
        =>actor!=Guid.Empty&&session!=Guid.Empty&&owner!=Guid.Empty&&actor!=owner&&reviewers.Contains(actor)&&now.Kind==DateTimeKind.Utc;
    public sealed record Review(Guid Id,Guid ExternalCaseId,Guid UserId,string Realm,string ReplacementFingerprint,string State,Guid OpenedBy,Guid? ReviewedBy,DateTime CreatedUtc,DateTime ExpiresUtc,DateTime? ReviewedUtc);
    public async Task<Guid?> Open(Guid actor,Guid session,Guid owner,Guid externalCaseId,string realm,string replacementPublicKey,bool reportsBothPrimarySourcesLost,DateTime now,CancellationToken ct)
    {
        if(!reportsBothPrimarySourcesLost||externalCaseId==Guid.Empty||!ValidActor(actor,session,owner,now)||
            !DarkIdentityProof.ValidRealm(realm)||!DarkIdentityProof.CanonicalKey(replacementPublicKey,out var fingerprint))return null;
        await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.Serializable,ct);
        if(!await Authorized(actor,session,owner,now).AnyAsync(ct)||
           !await db.Users.AnyAsync(x=>x.Id==owner&&x.IsActive,ct)||
           await db.DarkIdentityKeys.AnyAsync(x=>x.Fingerprint==fingerprint,ct)||
           await db.DarkIdentityRecoveryReviews.AnyAsync(x=>x.ExternalCaseId==externalCaseId||
               x.UserId==owner&&x.Realm==realm&&x.State=="pending"&&x.ExpiresUtc>now,ct))return null;
        var row=new DarkIdentityRecoveryReview{Id=Guid.NewGuid(),UserId=owner,ExternalCaseId=externalCaseId,OpenedBy=actor,
            Realm=realm,ReplacementFingerprint=fingerprint,CreatedUtc=now,ExpiresUtc=now.AddHours(24)};
        db.DarkIdentityRecoveryReviews.Add(row);
        await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);return row.Id;
    }
    // Records the external reviewer's decision, not independent verification of the person's identity.
    // No mutation to Users, roles, keys, challenges, refresh tokens or device grants.
    public async Task<bool> Decide(Guid actor,Guid session,Guid owner,Guid id,string realm,string replacementPublicKey,bool identityReviewed,DateTime now,CancellationToken ct)
    {
        if(id==Guid.Empty||!ValidActor(actor,session,owner,now)||!DarkIdentityProof.ValidRealm(realm)||
            !DarkIdentityProof.CanonicalKey(replacementPublicKey,out var fingerprint))return false;
        return await db.DarkIdentityRecoveryReviews.Where(x=>x.Id==id&&x.UserId==owner&&x.Realm==realm&&
            x.ReplacementFingerprint==fingerprint&&x.State=="pending"&&x.CreatedUtc<=now&&x.ExpiresUtc>now&&
            db.Users.Any(u=>u.Id==owner&&u.IsActive)&&
            !db.DarkIdentityKeys.Any(k=>k.Fingerprint==fingerprint)&&
            Authorized(actor,session,owner,now).Any())
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.State,identityReviewed?"identity-reviewed":"rejected")
                .SetProperty(x=>x.ReviewedBy,actor).SetProperty(x=>x.ReviewedUtc,now),ct)==1;
    }
    public async Task<Review?> Read(Guid actor,Guid session,Guid owner,Guid id,string realm,DateTime now,CancellationToken ct)
    {
        if(!ValidActor(actor,session,owner,now)||!DarkIdentityProof.ValidRealm(realm)||!await Authorized(actor,session,owner,now).AnyAsync(ct))return null;
        var x=await db.DarkIdentityRecoveryReviews.AsNoTracking().SingleOrDefaultAsync(r=>r.Id==id&&r.UserId==owner&&r.Realm==realm,ct);
        return x is null?null:new Review(x.Id,x.ExternalCaseId,x.UserId,x.Realm,x.ReplacementFingerprint,
            x.State=="pending"&&x.ExpiresUtc<=now?"expired":x.State,x.OpenedBy,x.ReviewedBy,x.CreatedUtc,x.ExpiresUtc,x.ReviewedUtc);
    }
}
