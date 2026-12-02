using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

public sealed record IdentityMetricsHour(string HourUtc,long Completed,long Retrying,long Dead);
public sealed record IdentityMetricsError(string Code,long Count);
public sealed record IdentityMetricsDuration(string Band,long Count);
public sealed record IdentityMetricsSnapshot(string Mode,IdentityMetricsHour[] Hours,IdentityMetricsError[] Errors,
    IdentityMetricsDuration[] Durations,string Quarantined,string WorkerHealth,string FreshReplicas,string StaleReplicas);

// Only fixed low-cardinality aggregates, no event-level history. Counts are attempts, not users.
public sealed class IdentityObservabilityLedger(AuthDbContext db)
{
    private static readonly string[] Codes=["source-unavailable","stale-observation","reconcile-conflict",
        "invalid-observation","source-timeout","reconcile-failure","obsolete-attempt","lease-expired"];
    private static readonly string[] Bands=["under-1s","1-5s","over-5s","unknown"];
    public static DateTime Hour(DateTime utc)
    {
        if(utc.Kind!=DateTimeKind.Utc)throw new ArgumentException("UTC required");
        return new DateTime(utc.Year,utc.Month,utc.Day,utc.Hour,0,0,DateTimeKind.Utc);
    }
    public static string Duration(TimeSpan elapsed)=>elapsed<TimeSpan.Zero?"unknown":
        elapsed<TimeSpan.FromSeconds(1)?"under-1s":elapsed<=TimeSpan.FromSeconds(5)?"1-5s":"over-5s";

    // Must run in the same transaction as the successful queue CAS; no double counting on retries.
    internal async Task RecordAsync(DateTime now,string outcome,string code,string band,CancellationToken ct)
    {
        if(db.Database.CurrentTransaction is null||!Bands.Contains(band)||
            !(outcome=="completed"&&code==""||(outcome is "retrying" or "dead")&&Codes.Contains(code)))
            throw new InvalidOperationException("Invalid metric write");
        var hour=Hour(now);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO identity_metric_hours ("HourUtc","Outcome","ErrorCode","DurationBand","Count")
            VALUES ({hour},{outcome},{code},{band},1)
            ON CONFLICT ("HourUtc","Outcome","ErrorCode","DurationBand")
            DO UPDATE SET "Count"=identity_metric_hours."Count"+1
            """,ct);
    }

    // Only technical aggregates older than 7 days, not the receipt/replay ledger.
    internal Task<int> PruneAsync(DateTime now,CancellationToken ct)=>db.Set<IdentityMetricHour>()
        .Where(x=>x.HourUtc<Hour(now).AddDays(-7)).ExecuteDeleteAsync(ct);

    public async Task<IdentityMetricsSnapshot> ReadAsync(DateTime now,CancellationToken ct,bool workerConfigured=false)
    {
        var end=Hour(now);var start=end.AddHours(-23);
        var rows=await db.Set<IdentityMetricHour>().AsNoTracking()
            .Where(x=>x.HourUtc>=start&&x.HourUtc<=end&&
                (x.Outcome=="completed"&&x.ErrorCode==""||
                    (x.Outcome=="retrying"||x.Outcome=="dead")&&Codes.Contains(x.ErrorCode))&&Bands.Contains(x.DurationBand))
            .OrderBy(x=>x.HourUtc).Take(24*17*4).ToArrayAsync(ct);
        var hours=Enumerable.Range(0,24).Select(i=>{
            var h=start.AddHours(i);
            var group=rows.Where(x=>x.HourUtc.Ticks==h.Ticks);
            return new IdentityMetricsHour(h.ToString("yyyy-MM-dd'T'HH':00:00Z'",System.Globalization.CultureInfo.InvariantCulture),
                group.Where(x=>x.Outcome=="completed").Sum(x=>x.Count),
                group.Where(x=>x.Outcome=="retrying").Sum(x=>x.Count),
                group.Where(x=>x.Outcome=="dead").Sum(x=>x.Count));
        }).ToArray();
        var errors=Codes.Select(code=>new IdentityMetricsError(code,rows.Where(x=>x.ErrorCode==code).Sum(x=>x.Count))).ToArray();
        var durations=Bands.Select(b=>new IdentityMetricsDuration(b,rows.Where(x=>x.DurationBand==b).Sum(x=>x.Count))).ToArray();
        var quarantined=await db.Set<KycWebhookWork>().AsNoTracking().Where(x=>x.State==KycWebhookWorker.Dead).Take(100).CountAsync(ct);
        var heartbeat=await new IdentityWorkerHeartbeatLedger(db).ReadAsync(now,workerConfigured,ct);
        return new("diagnostic-pilot",hours,errors,durations,IdentityOperationsLedger.Band(quarantined),
            heartbeat.Health,heartbeat.FreshReplicas,heartbeat.StaleReplicas);
    }
}
