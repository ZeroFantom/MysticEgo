using System.Data;
using System.Security.Cryptography;
using System.Text;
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
    public const string RecoveryProofProtocol="mysticego.darkidentity.recovery-proof.v1";
    public sealed record ProofTicket(Guid ReviewId,string PayloadBase64,DateTime ExpiresUtc);
    private static byte[] RecoveryPayload(DarkIdentityRecoveryReview review,DarkIdentityRecoveryProof proof)
        =>Encoding.UTF8.GetBytes(string.Join("\n",RecoveryProofProtocol,review.Realm,review.UserId.ToString("D"),
            review.Id.ToString("D"),review.ReplacementFingerprint,proof.OperatorId.ToString("D"),
            proof.SessionId.ToString("D"),proof.Nonce,
            new DateTimeOffset(DateTime.SpecifyKind(proof.ExpiresUtc,DateTimeKind.Utc)).ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture)));
    private IQueryable<DarkIdentityRecoveryReview> EligibleReview(Guid actor,Guid session,Guid owner,Guid id,string realm,string fingerprint,DateTime now)
        =>db.DarkIdentityRecoveryReviews.Where(x=>x.Id==id&&x.UserId==owner&&x.Realm==realm&&x.ReplacementFingerprint==fingerprint&&
            x.State=="identity-reviewed"&&x.ReviewedBy==actor&&x.ReviewedUtc!=null&&x.ReviewedUtc<=now&&x.ExpiresUtc>now&&
            db.Users.Any(u=>u.Id==owner&&u.IsActive)&&!db.DarkIdentityKeys.Any(k=>k.Fingerprint==fingerprint)&&
            Authorized(actor,session,owner,now).Any());
    // One short-lived challenge per reviewed case. Expired cases require a new manual review.
    // Unwired diagnostic only: the key owner signs externally; the reviewer relays the proof.
    public async Task<ProofTicket?> BeginProof(Guid actor,Guid session,Guid owner,Guid id,string realm,string publicKey,DateTime now,CancellationToken ct)
    {
        if(!ValidActor(actor,session,owner,now)||!DarkIdentityProof.ValidRealm(realm)||
           !DarkIdentityProof.CanonicalKey(publicKey,out var fingerprint))return null;
        await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.Serializable,ct);
        var review=await EligibleReview(actor,session,owner,id,realm,fingerprint,now).AsNoTracking().SingleOrDefaultAsync(ct);
        if(review is null||await db.DarkIdentityRecoveryProofs.AnyAsync(p=>p.ReviewId==id,ct))return null;
        var expires=now.AddMinutes(2);
        var reviewExpiry=DateTime.SpecifyKind(review.ExpiresUtc,DateTimeKind.Utc);
        if(expires>reviewExpiry)expires=reviewExpiry;
        var proof=new DarkIdentityRecoveryProof{ReviewId=id,OperatorId=actor,SessionId=session,
            Nonce=Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant(),CreatedUtc=now,ExpiresUtc=expires};
        db.DarkIdentityRecoveryProofs.Add(proof);await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        return new(id,Convert.ToBase64String(RecoveryPayload(review,proof)),expires);
    }
    public async Task<bool> CompleteProof(Guid actor,Guid session,Guid owner,Guid id,string realm,string publicKey,string signature,DateTime now,CancellationToken ct)
    {
        if(!ValidActor(actor,session,owner,now)||!DarkIdentityProof.ValidRealm(realm)||
           !DarkIdentityProof.CanonicalKey(publicKey,out var fingerprint))return false;
        var eligible=EligibleReview(actor,session,owner,id,realm,fingerprint,now);
        var review=await eligible.AsNoTracking().SingleOrDefaultAsync(ct);
        var pending=db.DarkIdentityRecoveryProofs.Where(p=>p.ReviewId==id&&p.OperatorId==actor&&p.SessionId==session&&p.CreatedUtc<=now&&p.ExpiresUtc>now&&p.ConsumedUtc==null);
        var proof=await pending.AsNoTracking().SingleOrDefaultAsync(ct);
        if(review is null||proof is null||!DarkIdentityProof.Verify(publicKey,RecoveryPayload(review,proof),signature))return false;
        return await pending.Where(p=>eligible.Any(r=>r.Id==p.ReviewId)&&p.Nonce==proof.Nonce&&p.ExpiresUtc==proof.ExpiresUtc)
            .ExecuteUpdateAsync(s=>s.SetProperty(p=>p.ConsumedUtc,now),ct)==1;
    }
    public async Task<Review?> Read(Guid actor,Guid session,Guid owner,Guid id,string realm,DateTime now,CancellationToken ct)
    {
        if(!ValidActor(actor,session,owner,now)||!DarkIdentityProof.ValidRealm(realm)||!await Authorized(actor,session,owner,now).AnyAsync(ct))return null;
        var x=await db.DarkIdentityRecoveryReviews.AsNoTracking().SingleOrDefaultAsync(r=>r.Id==id&&r.UserId==owner&&r.Realm==realm,ct);
        return x is null?null:new Review(x.Id,x.ExternalCaseId,x.UserId,x.Realm,x.ReplacementFingerprint,
            x.State=="pending"&&x.ExpiresUtc<=now?"expired":x.State,x.OpenedBy,x.ReviewedBy,x.CreatedUtc,x.ExpiresUtc,x.ReviewedUtc);
    }
}
