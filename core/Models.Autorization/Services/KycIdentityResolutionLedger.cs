using System.Data;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

// Isolated internal prototype. A trusted caller must derive reviewer/session from authenticated
// claims, perform fresh reauthentication and independently substantiate canonical identity resolution.
// A review case ID is correlation, not evidence. No HTTP, DI registration or production activation.
public sealed class KycIdentityResolutionLedger(AuthDbContext db,IReadOnlySet<Guid> reviewers)
{
    public enum Result { Invalid, DuplicateOrConflict, Recorded }
    private static DateTime Normalize(DateTime utc)=>new(utc.Ticks-utc.Ticks%10,DateTimeKind.Utc);
    private IQueryable<RefreshToken> Authorized(Guid reviewer,Guid session,Guid user,DateTime now)
        =>db.RefreshTokens.Where(t=>reviewer!=user&&t.UserId==reviewer&&t.SessionId==session&&
            t.ExpiresAt>now&&t.User!.IsActive&&db.UserRoles.Any(r=>r.UserId==reviewer&&r.Role.Code=="system.developer"));
    private static bool Conflict(DbUpdateException ex)=>
        ex.InnerException is Npgsql.PostgresException {SqlState:"23505"}||
        ex.InnerException is Microsoft.Data.Sqlite.SqliteException {SqliteErrorCode:19,SqliteExtendedErrorCode:1555 or 2067};

    // Null resolvedPerson means an independently reviewed new canonical identity.
    // An existing PersonId may only be retained by its current account; never transfer/merge here.
    // Synthetic policy bounds are deliberately conservative and are not production KYC policy.
    public async Task<Result> ApproveAsync(Guid reviewer,Guid session,Guid user,Guid attempt,long revision,
        Guid reviewCaseId,long evidenceVersion,Guid? resolvedPerson,DateTime now,DateTime validUntil,CancellationToken ct)
    {
        if(reviewer==Guid.Empty||session==Guid.Empty||user==Guid.Empty||attempt==Guid.Empty||reviewCaseId==Guid.Empty||
            resolvedPerson==Guid.Empty||reviewer==user||!reviewers.Contains(reviewer)||revision<=0||revision==long.MaxValue||
            evidenceVersion<=0||now.Kind!=DateTimeKind.Utc||validUntil.Kind!=DateTimeKind.Utc)return Result.Invalid;
        now=Normalize(now);validUntil=Normalize(validUntil);
        if(validUntil<=now||validUntil-now>TimeSpan.FromDays(30))return Result.Invalid;
        var freshAfter=now.AddMinutes(-5);
        var evidence=db.Set<KycProviderEvidence>().Where(e=>e.AttemptId==attempt&&e.UserId==user&&
            e.Version==evidenceVersion&&e.Outcome==(int)KycProviderOutcome.Approved&&
            e.ObservedUtc!=null&&e.ObservedUtc<=now&&e.ObservedUtc<e.SessionExpiresUtc&&
            e.ReconciledUtc>=freshAfter&&e.ReconciledUtc<=now);
        var current=db.Set<AccountKycState>().Where(s=>s.UserId==user&&s.AttemptId==attempt&&
            s.Revision==revision&&s.State==KycLifecycleLedger.NeedsReview&&s.UpdatedUtc<=now&&
            db.Users.Any(u=>u.Id==user&&u.IsActive));
        await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.Serializable,ct);
        if(!await Authorized(reviewer,session,user,now).AnyAsync(ct)||
            !await evidence.AnyAsync(ct)||!await current.AnyAsync(ct))return Result.Invalid;
        if(await db.Set<KycIdentityDecision>().AnyAsync(d=>d.AttemptId==attempt||d.ReviewCaseId==reviewCaseId,ct))
            return Result.DuplicateOrConflict;
        var binding=await db.Set<PersonAccountBinding>().AsNoTracking().SingleOrDefaultAsync(b=>b.UserId==user,ct);
        Guid person;
        if(binding is null)
        {
            // Existing canonical IDs cannot be moved to another user or fabricated by the caller.
            if(resolvedPerson.HasValue)return Result.DuplicateOrConflict;
            person=Guid.NewGuid();
            db.Set<PersonAccountBinding>().Add(new(){PersonId=person,UserId=user,CreatedUtc=now});
        }
        else
        {
            if(resolvedPerson!=binding.PersonId)return Result.DuplicateOrConflict;
            person=binding.PersonId;
        }
        db.Set<KycIdentityDecision>().Add(new(){AttemptId=attempt,UserId=user,PersonId=person,ReviewCaseId=reviewCaseId,
            ReviewerId=reviewer,EvidenceVersion=evidenceVersion,DecidedUtc=now,ValidUntilUtc=validUntil});
        try
        {
            await db.SaveChangesAsync(ct);
            var count=await current.Where(s=>evidence.Any()&&Authorized(reviewer,session,user,now).Any())
                .ExecuteUpdateAsync(set=>set.SetProperty(s=>s.State,KycLifecycleLedger.Verified)
                    .SetProperty(s=>s.Revision,s=>s.Revision+1).SetProperty(s=>s.UpdatedUtc,now)
                    .SetProperty(s=>s.VerifiedUntilUtc,(DateTime?)validUntil),ct);
            if(count!=1){await tx.RollbackAsync(ct);db.ChangeTracker.Clear();return Result.DuplicateOrConflict;}
            await tx.CommitAsync(ct);
            return Result.Recorded;
        }
        catch(DbUpdateException ex) when(Conflict(ex))
        {await tx.RollbackAsync(ct);db.ChangeTracker.Clear();return Result.DuplicateOrConflict;}
    }
}
