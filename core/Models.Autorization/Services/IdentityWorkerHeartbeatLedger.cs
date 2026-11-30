using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

public sealed record IdentityWorkerSummary(string Health,string FreshReplicas,string StaleReplicas);

// Observed process instances, not a configured replica inventory or provider health check.
public sealed class IdentityWorkerHeartbeatLedger(AuthDbContext db)
{
    public async Task PulseAsync(Guid instance,DateTime now,bool failed,CancellationToken ct)
    {
        if(instance==Guid.Empty||now.Kind!=DateTimeKind.Utc)throw new ArgumentException("Invalid heartbeat");
        now=new DateTime(now.Ticks-now.Ticks%10,DateTimeKind.Utc);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO identity_worker_heartbeats ("InstanceId","SeenUtc","IterationFailed")
            VALUES ({instance},{now},{failed})
            ON CONFLICT ("InstanceId") DO UPDATE SET "SeenUtc"=excluded."SeenUtc","IterationFailed"=excluded."IterationFailed"
            WHERE identity_worker_heartbeats."SeenUtc"<excluded."SeenUtc"
            """,ct);
        await db.Set<IdentityWorkerHeartbeat>().Where(x=>x.SeenUtc<now.AddDays(-1)).ExecuteDeleteAsync(ct);
    }

    public async Task<IdentityWorkerSummary> ReadAsync(DateTime now,bool configured,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc)throw new ArgumentException("UTC required");
        var rows=db.Set<IdentityWorkerHeartbeat>().AsNoTracking().Where(x=>x.SeenUtc>=now.AddDays(-1)&&x.SeenUtc<=now);
        var fresh=rows.Where(x=>x.SeenUtc>=now.AddSeconds(-90));
        var active=await fresh.Take(100).CountAsync(ct);
        var stale=await rows.Where(x=>x.SeenUtc<now.AddSeconds(-90)).Take(100).CountAsync(ct);
        var failed=await fresh.AnyAsync(x=>x.IterationFailed,ct);
        var health=active>0?(failed?"iteration-failed":"observed"):stale>0?"stale":configured?"unknown":"not-configured";
        return new(health,IdentityOperationsLedger.Band(active),IdentityOperationsLedger.Band(stale));
    }
}
