using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

// Unwired internal prototype. A trusted caller selects and authenticates the issuer adapter.
// ReadStoredAsync is a diagnostic projection, not a live authorization or legal consent check.
public sealed class AgeEvidenceLedger(AuthDbContext db,IAgeEvidenceSource source)
{
    public enum Result { Invalid, Unavailable, Stale, Conflict, Unchanged, Recorded }
    private static DateTime Normalize(DateTime utc)=>new(utc.Ticks-utc.Ticks%10,DateTimeKind.Utc);
    private bool Valid(Guid person,int threshold,int policy,DateTime now)=>
        person!=Guid.Empty&&threshold is >=1 and <=120&&policy>0&&now.Kind==DateTimeKind.Utc&&
        source.IssuerId is {Length:>0 and <=64}&&source.IssuerId.All(c=>char.IsAsciiLetterOrDigit(c)||c is '-' or '_');
    private IQueryable<PersonAgeEvidence> Rows(Guid person,int threshold,int policy)=>db.Set<PersonAgeEvidence>()
        .Where(x=>x.PersonId==person&&x.Threshold==threshold&&x.PolicyRevision==policy);
    // A raw lifecycle status without a matching independent decision cannot satisfy this check.
    private IQueryable<PersonAccountBinding> Current(Guid person,DateTime now)=>db.Set<PersonAccountBinding>()
        .Where(b=>b.PersonId==person&&db.Users.Any(u=>u.Id==b.UserId&&u.IsActive)&&
            db.Set<AccountKycState>().Any(s=>s.UserId==b.UserId&&s.State==KycLifecycleLedger.Verified&&s.VerifiedUntilUtc>now&&
                db.Set<KycIdentityDecision>().Any(d=>d.AttemptId==s.AttemptId&&d.UserId==b.UserId&&d.PersonId==person&&
                    d.DecidedUtc<=now&&d.ValidUntilUtc>now&&db.Set<KycProviderEvidence>().Any(e=>e.AttemptId==d.AttemptId&&
                        e.UserId==b.UserId&&e.Version==d.EvidenceVersion&&e.Outcome==(int)KycProviderOutcome.Approved))));

    public async Task<AgePredicate> ReadStoredAsync(Guid person,int threshold,int policy,DateTime now,CancellationToken ct)
    {
        if(!Valid(person,threshold,policy,now))return AgePredicate.Unknown;
        now=Normalize(now);
        var row=await Rows(person,threshold,policy).AsNoTracking()
            .SingleOrDefaultAsync(x=>x.IssuerId==source.IssuerId&&!x.Revoked&&x.ReconciledUtc<=now&&
                Current(person,now).Any(),ct);
        return row is null?AgePredicate.Unknown:AgeAssurancePolicy.Evaluate(
            new(person,row.EvidenceId,threshold,(AgePredicate)row.Predicate,policy,
                new DateTimeOffset(DateTime.SpecifyKind(row.IssuedUtc,DateTimeKind.Utc)),
                new DateTimeOffset(DateTime.SpecifyKind(row.ExpiresUtc,DateTimeKind.Utc))),
            person,threshold,policy,new DateTimeOffset(now));
    }

    public async Task<Result> RefreshAsync(Guid person,int threshold,int policy,DateTime now,CancellationToken ct)
    {
        if(!Valid(person,threshold,policy,now))return Result.Invalid;
        now=Normalize(now);
        if(!await Current(person,now).AnyAsync(ct))return Result.Invalid;
        var row=await Rows(person,threshold,policy).AsNoTracking().SingleOrDefaultAsync(ct);
        if(row is not null&&row.IssuerId!=source.IssuerId)return Result.Conflict;
        // Never accept an attestation object directly from the applicant.
        var observation=await source.ReadAsync(person,threshold,policy,ct);
        if(observation is null)return Result.Unavailable;
        var a=observation.Attestation;
        var issued=Normalize(a.IssuedAt.UtcDateTime);var expires=Normalize(a.ExpiresAt.UtcDateTime);
        if(a.PersonId!=person||a.EvidenceId==Guid.Empty||a.Threshold!=threshold||a.PolicyRevision!=policy||
            a.Predicate is not (AgePredicate.AtLeast or AgePredicate.Below)||observation.Version<=0||
            issued>now||expires<=issued||(!observation.Revoked&&expires<=now))return Result.Invalid;
        if(!await Current(person,now).AnyAsync(ct))return Result.Conflict;
        if(row is null)
        {
            var added=new PersonAgeEvidence{PersonId=person,Threshold=threshold,PolicyRevision=policy,
                IssuerId=source.IssuerId,EvidenceId=a.EvidenceId,Version=observation.Version,Predicate=(int)a.Predicate,
                IssuedUtc=issued,ExpiresUtc=expires,ReconciledUtc=now,Revoked=observation.Revoked};
            db.Add(added);
            try{await db.SaveChangesAsync(ct);return Result.Recorded;}
            catch(DbUpdateException ex) when(ex.InnerException is Npgsql.PostgresException {SqlState:"23505"}||
                ex.InnerException is Microsoft.Data.Sqlite.SqliteException {SqliteErrorCode:19,SqliteExtendedErrorCode:1555 or 2067})
            {db.Entry(added).State=EntityState.Detached;return Result.Conflict;}
        }
        if(observation.Version<row.Version||issued<row.IssuedUtc||now<row.ReconciledUtc)return Result.Stale;
        var identical=row.EvidenceId==a.EvidenceId&&row.Predicate==(int)a.Predicate&&row.IssuedUtc==issued&&row.ExpiresUtc==expires;
        if(observation.Version==row.Version)
            return identical&&row.Revoked==observation.Revoked?Result.Unchanged:Result.Conflict;
        // Revocation cannot resurrect the same evidence; amendments require a newly issued ID.
        if(row.EvidenceId==a.EvidenceId&&(!identical||row.Revoked&&!observation.Revoked))return Result.Conflict;
        var count=await Rows(person,threshold,policy).Where(x=>x.IssuerId==source.IssuerId&&x.Version==row.Version&&
            Current(person,now).Any()).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.EvidenceId,a.EvidenceId)
                .SetProperty(x=>x.Version,observation.Version).SetProperty(x=>x.Predicate,(int)a.Predicate)
                .SetProperty(x=>x.IssuedUtc,issued).SetProperty(x=>x.ExpiresUtc,expires)
                .SetProperty(x=>x.ReconciledUtc,now).SetProperty(x=>x.Revoked,observation.Revoked),ct);
        return count==1?Result.Recorded:Result.Conflict;
    }
}
