using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

// Trusted, internal at-least-once runner. Leases fence queue/receipt completion, not the upstream
// read itself. Evidence mutations remain monotonic CAS in the reconciliation ledger.
public sealed class KycWebhookWorker(AuthDbContext db,IKycProvider provider,TimeProvider clock)
{
    public const int MaxAttempts=5;
    public const string Queued="queued",Leased="leased",Completed="completed",Dead="dead";
    public sealed record Lease(string EventId,Guid LeaseId,int Attempt);
    public enum Result { Idle, Completed, Retrying, Dead, LeaseLost }
    private DateTime Now(){var utc=clock.GetUtcNow().UtcDateTime;return new DateTime(utc.Ticks-utc.Ticks%10,DateTimeKind.Utc);}
    private IQueryable<KycWebhookWork> Work()=>db.Set<KycWebhookWork>().Where(x=>x.ProviderId==provider.ProviderId);
    private IQueryable<KycWebhookReceipt> Receipts()=>db.Set<KycWebhookReceipt>().Where(x=>x.ProviderId==provider.ProviderId);
    private IQueryable<KycWebhookWork> Owned(Lease lease,DateTime now)=>Work().Where(x=>x.EventId==lease.EventId&&
        x.State==Leased&&x.LeaseId==lease.LeaseId&&x.AttemptCount==lease.Attempt&&x.LeaseUntilUtc>now);

    public async Task<Lease?> ClaimAsync(CancellationToken ct)
    {
        if(provider.ProviderId is not {Length:>0 and <=64}||!provider.ProviderId.All(c=>char.IsAsciiLetterOrDigit(c)||c is '-' or '_'))
            throw new InvalidOperationException("Invalid worker provider");
        var now=Now();
        // Recover abandoned final attempts, recording exactly one terminal metric per CAS.
        var exhausted=Work().Where(x=>x.State==Leased&&x.LeaseUntilUtc<=now&&x.AttemptCount>=MaxAttempts);
        var expired=await exhausted.AsNoTracking().OrderBy(x=>x.LeaseUntilUtc).Take(16)
            .Select(x=>x.EventId).ToArrayAsync(ct);
        foreach(var eventId in expired)
        {
            await using var tx=await db.Database.BeginTransactionAsync(ct);
            var changed=await exhausted.Where(x=>x.EventId==eventId)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.State,Dead).SetProperty(x=>x.LeaseId,(Guid?)null)
                    .SetProperty(x=>x.LeaseUntilUtc,(DateTime?)null).SetProperty(x=>x.LastErrorCode,"lease-expired")
                    .SetProperty(x=>x.UpdatedUtc,now),ct);
            if(changed==1)await new IdentityObservabilityLedger(db).RecordAsync(now,"dead","lease-expired","unknown",ct);
            await tx.CommitAsync(ct);
        }
        await new IdentityObservabilityLedger(db).PruneAsync(now,ct);
        // Lazily materialize accepted, unprocessed receipts. A crash between intake and queue insert is recoverable.
        // INSERT ... ON CONFLICT prevents duplicate work on both supported providers.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO kyc_webhook_work ("ProviderId","EventId","State","AttemptCount","NextAttemptUtc","LastErrorCode","UpdatedUtc")
            SELECT r."ProviderId",r."EventId",{Queued},0,r."ReceivedUtc",{string.Empty}, {now}
            FROM kyc_webhook_receipts r WHERE r."ProviderId"={provider.ProviderId} AND r."ProcessedUtc" IS NULL
              AND r."ReceivedUtc"<={now}
              AND NOT EXISTS (SELECT 1 FROM kyc_webhook_work w WHERE w."ProviderId"=r."ProviderId" AND w."EventId"=r."EventId")
            ORDER BY r."ReceivedUtc",r."EventId" LIMIT 16
            ON CONFLICT ("ProviderId","EventId") DO NOTHING
            """,ct);
        var due=Work().Where(x=>x.AttemptCount<MaxAttempts&&
            ((x.State==Queued&&x.NextAttemptUtc<=now)||(x.State==Leased&&x.LeaseUntilUtc<=now)));
        var candidates=await due.AsNoTracking().OrderBy(x=>x.NextAttemptUtc).ThenBy(x=>x.EventId)
            .Select(x=>new{x.EventId,x.AttemptCount}).Take(16).ToArrayAsync(ct);
        foreach(var item in candidates)
        {
            var id=Guid.NewGuid();var until=now.AddMinutes(2);
            var count=await due.Where(x=>x.EventId==item.EventId&&x.AttemptCount==item.AttemptCount)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.State,Leased).SetProperty(x=>x.LeaseId,(Guid?)id)
                    .SetProperty(x=>x.LeaseUntilUtc,(DateTime?)until).SetProperty(x=>x.AttemptCount,x=>x.AttemptCount+1)
                    .SetProperty(x=>x.UpdatedUtc,now),ct);
            if(count==1)return new(item.EventId,id,item.AttemptCount+1);
        }
        return null;
    }

    public async Task<Result> RunOnceAsync(CancellationToken ct)
    {
        var lease=await ClaimAsync(ct);
        return lease is null?Result.Idle:await ProcessAsync(lease,ct);
    }

    public async Task<Result> ProcessAsync(Lease lease,CancellationToken ct)
    {
        var started=clock.GetTimestamp();
        if(!await Owned(lease,Now()).AnyAsync(ct))return Result.LeaseLost;
        var receipt=await Receipts().AsNoTracking().SingleOrDefaultAsync(x=>x.EventId==lease.EventId,ct);
        if(receipt is null)return Result.LeaseLost;
        if(receipt.ProcessedUtc!=null)return await Finish(lease,true,"",started,ct);
        var binding=await db.Set<KycProviderEvidence>().AsNoTracking()
            .SingleOrDefaultAsync(x=>x.AttemptId==receipt.AttemptId&&x.ProviderId==provider.ProviderId,ct);
        if(binding is null||!await db.Set<AccountKycState>().AnyAsync(s=>s.UserId==binding.UserId&&s.AttemptId==binding.AttemptId&&
            db.Users.Any(u=>u.Id==s.UserId&&u.IsActive),ct))
            return await Finish(lease,false,"obsolete-attempt",started,ct,true);
        string error;
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        try
        {
            var result=await new KycReconciliationLedger(db,provider).ReconcileAsync(binding.UserId,binding.AttemptId,Now(),timeout.Token);
            if(result is KycReconciliationLedger.Result.Recorded or KycReconciliationLedger.Result.Unchanged)
                return await Finish(lease,true,"",started,ct);
            error=result switch
            {
                KycReconciliationLedger.Result.Unavailable=>"source-unavailable",
                KycReconciliationLedger.Result.Stale=>"stale-observation",
                KycReconciliationLedger.Result.Conflict=>"reconcile-conflict",
                _=>"invalid-observation"
            };
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
        catch(OperationCanceledException){error="source-timeout";}
        catch(Exception){error="reconcile-failure";} // never persist exception messages, provider payload or stack
        return await Finish(lease,false,error,started,ct);
    }

    private async Task<Result> Finish(Lease lease,bool success,string error,long started,CancellationToken ct,bool permanent=false)
    {
        var now=Now();var terminal=!success&&(permanent||lease.Attempt>=MaxAttempts);
        var state=success?Completed:terminal?Dead:Queued;
        var next=success||terminal?now:now.AddSeconds(15*(1<<Math.Clamp(lease.Attempt-1,0,4)));
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        var count=await Owned(lease,now).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.State,state)
            .SetProperty(x=>x.LeaseId,(Guid?)null).SetProperty(x=>x.LeaseUntilUtc,(DateTime?)null)
            .SetProperty(x=>x.LastErrorCode,error).SetProperty(x=>x.NextAttemptUtc,next).SetProperty(x=>x.UpdatedUtc,now),ct);
        if(count!=1)return Result.LeaseLost;
        if(success)
            await Receipts().Where(x=>x.EventId==lease.EventId&&x.ProcessedUtc==null)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.ProcessedUtc,(DateTime?)now),ct);
        await new IdentityObservabilityLedger(db).RecordAsync(now,success?"completed":terminal?"dead":"retrying",
            error,IdentityObservabilityLedger.Duration(clock.GetElapsedTime(started)),ct);
        await tx.CommitAsync(ct);
        return success?Result.Completed:terminal?Result.Dead:Result.Retrying;
    }
}
