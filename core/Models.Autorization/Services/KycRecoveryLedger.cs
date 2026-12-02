using System.Data;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

// Internal, unwired prototype. Caller must authenticate the reviewer, require fresh reauth,
// independently verify the appeal and authorize reopening. Case ID is correlation, not evidence.
// Never resets credentials, grants access, moves a binding or marks identity verified.
public sealed class KycRecoveryLedger(AuthDbContext db,IReadOnlySet<Guid> reviewers)
{
    private IQueryable<RefreshToken> Authorized(Guid reviewer,Guid session,Guid user,DateTime now)
        =>db.RefreshTokens.Where(t=>reviewer!=user&&t.UserId==reviewer&&t.SessionId==session&&
            t.ExpiresAt>now&&t.User!.IsActive&&db.UserRoles.Any(r=>r.UserId==reviewer&&r.Role.Code=="system.developer"));

    public async Task<Guid?> ReopenAsync(Guid reviewer,Guid session,Guid user,Guid person,Guid previousAttempt,
        long revision,Guid caseId,DateTime now,CancellationToken ct)
    {
        if(reviewer==Guid.Empty||session==Guid.Empty||user==Guid.Empty||person==Guid.Empty||
            previousAttempt==Guid.Empty||caseId==Guid.Empty||reviewer==user||!reviewers.Contains(reviewer)||
            revision<=0||revision==long.MaxValue||now.Kind!=DateTimeKind.Utc)return null;
        now=new DateTime(now.Ticks-now.Ticks%10,DateTimeKind.Utc);
        var current=db.Set<AccountKycState>().Where(s=>s.UserId==user&&s.AttemptId==previousAttempt&&
            s.Revision==revision&&s.State==KycLifecycleLedger.Revoked&&s.UpdatedUtc<=now&&
            db.Users.Any(u=>u.Id==user&&u.IsActive)&&
            db.Set<PersonAccountBinding>().Any(b=>b.UserId==user&&b.PersonId==person)&&
            db.Set<KycIdentityDecision>().Any(d=>d.UserId==user&&d.PersonId==person&&d.DecidedUtc<=now));
        await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.Serializable,ct);
        if(!await Authorized(reviewer,session,user,now).AnyAsync(ct)||!await current.AnyAsync(ct)||
            await db.Set<KycRecoveryDecision>().AnyAsync(d=>d.CaseId==caseId||d.PreviousAttemptId==previousAttempt,ct))
            return null;
        var next=Guid.NewGuid();
        try
        {
            var changed=await current.Where(s=>Authorized(reviewer,session,user,now).Any())
                .ExecuteUpdateAsync(set=>set.SetProperty(s=>s.AttemptId,next)
                    .SetProperty(s=>s.State,KycLifecycleLedger.Pending).SetProperty(s=>s.Revision,s=>s.Revision+1)
                    .SetProperty(s=>s.UpdatedUtc,now).SetProperty(s=>s.VerifiedUntilUtc,(DateTime?)null),ct);
            if(changed!=1)return null;
            // Do not let old age evidence become usable merely by re-verifying the same person.
            // Retain the source version and evidence ID to reject replay of a revoked attestation.
            await db.Set<PersonAgeEvidence>().Where(a=>a.PersonId==person&&!a.Revoked)
                .ExecuteUpdateAsync(set=>set.SetProperty(a=>a.Revoked,true),ct);
            db.Set<KycRecoveryDecision>().Add(new(){CaseId=caseId,UserId=user,PersonId=person,
                PreviousAttemptId=previousAttempt,NewAttemptId=next,ReviewerId=reviewer,DecidedUtc=now});
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return next;
        }
        catch(DbUpdateException ex) when(ex.InnerException is Npgsql.PostgresException {SqlState:"23505"}||
            ex.InnerException is Microsoft.Data.Sqlite.SqliteException {SqliteErrorCode:19,SqliteExtendedErrorCode:1555 or 2067})
        {await tx.RollbackAsync(ct);db.ChangeTracker.Clear();return null;}
    }
}
