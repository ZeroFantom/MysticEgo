using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

/// <summary>
/// Isolated evidence reconciler. The caller must select a trusted, server-configured adapter;
/// never expose this class to clients or use its result as account verification.
/// No provider is registered in production, no HTTP or background processing.
/// </summary>
public sealed class KycReconciliationLedger(AuthDbContext db,IKycProvider provider)
{
    public enum Result { Unavailable, Invalid, Stale, Unchanged, Conflict, Recorded }

    private static bool Identifier(string? value,int max)=>value is {Length:>0}&&value.Length<=max&&
        value.All(c=>char.IsAsciiLetterOrDigit(c)||c is '-' or '_');
    private static bool Valid(Guid user,Guid attempt,DateTime now)=>user!=Guid.Empty&&attempt!=Guid.Empty&&now.Kind==DateTimeKind.Utc;
    // PostgreSQL persists timestamps at microsecond precision; use the same precision on both providers.
    private static DateTime Normalize(DateTime utc)=>new(utc.Ticks-utc.Ticks%10,DateTimeKind.Utc);
    private IQueryable<AccountKycState> Current(Guid user,Guid attempt)=>db.Set<AccountKycState>()
        .Where(x=>x.UserId==user&&x.AttemptId==attempt&&db.Users.Any(u=>u.Id==user&&u.IsActive));
    private IQueryable<KycProviderEvidence> Bound(Guid user,Guid attempt)=>db.Set<KycProviderEvidence>()
        .Where(x=>x.UserId==user&&x.AttemptId==attempt&&x.ProviderId==provider.ProviderId);
    private static bool UniqueViolation(DbUpdateException ex)=>
        ex.InnerException is Npgsql.PostgresException {SqlState:"23505"}||
        ex.InnerException is Microsoft.Data.Sqlite.SqliteException {SqliteErrorCode:19,SqliteExtendedErrorCode:1555 or 2067};

    // Session metadata only, no bearer URL stored. Hosted verification is deliberately unavailable in this slice.
    public async Task<Result> AttachAsync(Guid user,Guid attempt,DateTime now,CancellationToken ct)
    {
        if(!Valid(user,attempt,now)||!Identifier(provider.ProviderId,64))return Result.Invalid;
        now=Normalize(now);
        if(!await Current(user,attempt).AnyAsync(x=>x.State==KycLifecycleLedger.Pending,ct))return Result.Invalid;
        var existing=await db.Set<KycProviderEvidence>().AsNoTracking().SingleOrDefaultAsync(x=>x.AttemptId==attempt,ct);
        if(existing is not null)
            return existing.UserId==user&&existing.ProviderId==provider.ProviderId?Result.Unchanged:Result.Conflict;
        // Only the adapter's own authoritative start result is accepted.
        var session=await provider.StartAsync(attempt,ct);
        if(session.AttemptId!=attempt||!Identifier(session.ProviderReference,160)||session.HostedVerificationUri is not null||
            Normalize(session.ExpiresAt.UtcDateTime)<=now)return Result.Invalid;
        // A concurrent renewal/retirement must not make old evidence usable. All reads and writes
        // below require the current attempt; the historic row is never transferred to a new attempt.
        if(!await Current(user,attempt).AnyAsync(x=>x.State==KycLifecycleLedger.Pending,ct))return Result.Conflict;
        var row=new KycProviderEvidence{AttemptId=attempt,UserId=user,ProviderId=provider.ProviderId,
            ProviderReference=session.ProviderReference,CreatedUtc=now,SessionExpiresUtc=Normalize(session.ExpiresAt.UtcDateTime)};
        db.Add(row);
        try{await db.SaveChangesAsync(ct);return Result.Recorded;}
        catch(DbUpdateException ex) when(UniqueViolation(ex))
        {db.Entry(row).State=EntityState.Detached;return Result.Conflict;}
    }

    private static bool Allowed(int? previous,KycProviderOutcome next)
        =>previous switch
        {
            null=>true,
            (int)KycProviderOutcome.Pending=>true,
            (int)KycProviderOutcome.NeedsReview=>next!=KycProviderOutcome.Pending,
            (int)KycProviderOutcome.Approved=>next is KycProviderOutcome.Approved or KycProviderOutcome.Revoked,
            (int)KycProviderOutcome.Declined=>next is KycProviderOutcome.Declined or KycProviderOutcome.Revoked,
            (int)KycProviderOutcome.Expired=>next is KycProviderOutcome.Expired or KycProviderOutcome.Revoked,
            (int)KycProviderOutcome.Revoked=>next==KycProviderOutcome.Revoked,
            _=>false
        };

    public async Task<Result> ReconcileAsync(Guid user,Guid attempt,DateTime now,CancellationToken ct)
    {
        if(!Valid(user,attempt,now)||!Identifier(provider.ProviderId,64))return Result.Invalid;
        now=Normalize(now);
        if(!await Current(user,attempt).AnyAsync(ct))return Result.Invalid;
        var row=await Bound(user,attempt).AsNoTracking().SingleOrDefaultAsync(ct);
        if(row is null)return Result.Invalid;
        // An external webhook or client result cannot be supplied here. Read the bound reference directly.
        var observation=await provider.ReadAsync(attempt,row.ProviderReference,ct);
        if(observation is null)return Result.Unavailable;
        var observed=Normalize(observation.ObservedAt.UtcDateTime);
        if(observation.AttemptId!=attempt||!string.Equals(observation.ProviderReference,row.ProviderReference,StringComparison.Ordinal)||
            observation.Version<=0||!Enum.IsDefined(observation.Outcome)||observed>now||
            (observation.Outcome==KycProviderOutcome.Approved&&observed>=row.SessionExpiresUtc))
            return Result.Invalid;
        if(observation.Version<row.Version||row.ObservedUtc is DateTime last&&observed<last||
            row.ReconciledUtc is DateTime checkedAt&&now<checkedAt)return Result.Stale;
        if(observation.Version==row.Version)
            return row.Outcome==(int)observation.Outcome&&row.ObservedUtc==observed?Result.Unchanged:Result.Conflict;
        if(!Allowed(row.Outcome,observation.Outcome))return Result.Conflict;

        var version=observation.Version;
        var outcome=(int?)observation.Outcome;
        var count=await Bound(user,attempt).Where(x=>x.Version==row.Version&&
            Current(user,attempt).Any())
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Version,version).SetProperty(x=>x.Outcome,outcome)
                .SetProperty(x=>x.ObservedUtc,(DateTime?)observed).SetProperty(x=>x.ReconciledUtc,(DateTime?)now),ct);
        return count==1?Result.Recorded:Result.Conflict;
    }
}
