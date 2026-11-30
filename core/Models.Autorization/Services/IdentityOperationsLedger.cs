using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

// Technical snapshot, not an availability probe or an identity/admission decision.
// No breakdown by person, issuer, age, region, outcome or event identifier.
public sealed record IdentityOperationsSnapshot(string Mode,string WebhookBacklog,string StaleWebhookBacklog,
    string UnreconciledEvidence,string ProviderHealth,string WorkerHealth);

public sealed class IdentityOperationsLedger(AuthDbContext db)
{
    public static string Band(int count)=>count switch {0=>"none",<10=>"1-9",<100=>"10-99",_=>"100+"};
    public async Task<IdentityOperationsSnapshot> ReadAsync(DateTime now,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc)throw new ArgumentException("UTC required",nameof(now));
        var stale=now.AddMinutes(-15);
        // Cap work and returned cardinality; no raw entity materialization.
        var pending=await db.Set<KycWebhookReceipt>().AsNoTracking()
            .Where(x=>x.ProcessedUtc==null).Select(x=>x.EventId).Take(100).CountAsync(ct);
        var delayed=await db.Set<KycWebhookReceipt>().AsNoTracking()
            .Where(x=>x.ProcessedUtc==null&&x.ReceivedUtc<=stale).Select(x=>x.EventId).Take(100).CountAsync(ct);
        var evidence=await db.Set<KycProviderEvidence>().AsNoTracking()
            .Where(x=>x.Version==0&&db.Set<AccountKycState>().Any(s=>s.AttemptId==x.AttemptId&&s.UserId==x.UserId&&
                s.State==KycLifecycleLedger.Pending)).Select(x=>x.AttemptId).Take(100).CountAsync(ct);
        // No real provider or worker is registered by this prototype. Do not fabricate health.
        return new("diagnostic-pilot",Band(pending),Band(delayed),Band(evidence),"not-configured","not-configured");
    }
}
