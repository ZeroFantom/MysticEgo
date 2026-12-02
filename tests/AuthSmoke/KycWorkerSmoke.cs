using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;
using Result=Models.Autorization.Services.KycWebhookWorker.Result;

internal static class KycWorkerSmoke
{
    private sealed class Clock(DateTime now):TimeProvider
    {
        public DateTime Now {get;set;}=now;
        public override DateTimeOffset GetUtcNow()=>new(Now);
    }
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options,SyntheticKycProvider provider,Guid attempt,DateTime now)
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        // Match receipt intake precision and leave a full second before claim, on both providers.
        var clock=new Clock(new DateTime(now.Ticks-now.Ticks%10,DateTimeKind.Utc));
        async Task Add(string id,Guid ownerAttempt)
        {
            await using var db=new AuthDbContext(options);
            db.Set<KycWebhookReceipt>().Add(new(){ProviderId=provider.ProviderId,EventId=id,AttemptId=ownerAttempt,
                BodyDigest=new string('A',64),ReceivedUtc=clock.Now});
            await db.SaveChangesAsync();
        }
        async Task<KycWebhookWorker.Lease?> Claim()
        {
            await using var db=new AuthDbContext(options);
            return await new KycWebhookWorker(db,provider,clock).ClaimAsync(default);
        }
        async Task<Result> Process(KycWebhookWorker.Lease lease)
        {
            await using var db=new AuthDbContext(options);
            return await new KycWebhookWorker(db,provider,clock).ProcessAsync(lease,default);
        }
        async Task<Result> Tick()
        {
            await using var db=new AuthDbContext(options);
            return await new KycWebhookWorker(db,provider,clock).RunOnceAsync(default);
        }
        await Add("worker-race",attempt);
        clock.Now=clock.Now.AddSeconds(1);
        var claims=await Task.WhenAll(Claim(),Claim());
        Require(claims.Count(x=>x is not null)==1,"Expected one current lease; actual "+claims.Count(x=>x is not null));
        var old=claims.Single(x=>x is not null)!;
        Require(await Claim()==null,"Active lease stolen");
        clock.Now=clock.Now.AddMinutes(2).AddSeconds(1);
        var renewed=await Claim()??throw new Exception("Abandoned lease not recovered");
        Require(renewed.LeaseId!=old.LeaseId&&renewed.Attempt==2&&await Process(old)==Result.LeaseLost,"Old lease not fenced");
        provider.SetAvailable(false);
        Require(await Process(renewed)==Result.Retrying&&await Tick()==Result.Idle,"Retry backoff not applied");
        provider.SetAvailable(true);
        clock.Now=clock.Now.AddSeconds(30);
        Require(await Tick()==Result.Completed&&await Tick()==Result.Idle,"Durable recovery failed");
        await Add("worker-dead",attempt);
        provider.SetAvailable(false);
        for(var i=1;i<=KycWebhookWorker.MaxAttempts;i++)
        {
            Require(await Tick()==(i==KycWebhookWorker.MaxAttempts?Result.Dead:Result.Retrying),"Bounded retry failed");
            clock.Now=clock.Now.AddMinutes(5);
        }
        provider.SetAvailable(true);
        Require(await Tick()==Result.Idle,"Dead job retried");
        await Add("worker-obsolete",Guid.NewGuid());
        Require(await Tick()==Result.Dead,"Obsolete attempt not quarantined");
        await using(var db=new AuthDbContext(options))
        {
            var rows=await db.Set<KycWebhookWork>().AsNoTracking().Where(x=>x.ProviderId==provider.ProviderId).ToArrayAsync();
            Require(rows.Single(x=>x.EventId=="worker-race").State==KycWebhookWorker.Completed&&
                rows.Single(x=>x.EventId=="worker-dead").LastErrorCode=="reconcile-failure"&&
                rows.Single(x=>x.EventId=="worker-dead").AttemptCount==KycWebhookWorker.MaxAttempts&&
                rows.Single(x=>x.EventId=="worker-obsolete").LastErrorCode=="obsolete-attempt","Work state or safe error codes incorrect");
            Require(await db.Set<KycWebhookReceipt>().AnyAsync(x=>x.EventId=="worker-race"&&x.ProcessedUtc!=null)&&
                await db.Set<KycWebhookReceipt>().AnyAsync(x=>x.EventId=="worker-dead"&&x.ProcessedUtc==null),
                "Receipt completion boundary failed");
        }
        await using(var db=new AuthDbContext(options))
        {
            var history=await new IdentityObservabilityLedger(db).ReadAsync(clock.Now,default);
            Require(history.Hours.Length==24&&history.Hours.Sum(x=>x.Completed)==1&&
                history.Hours.Sum(x=>x.Retrying)==5&&history.Hours.Sum(x=>x.Dead)==2&&
                history.Errors.Single(x=>x.Code=="reconcile-failure").Count==6&&
                history.Errors.Single(x=>x.Code=="obsolete-attempt").Count==1&&
                history.Durations.Sum(x=>x.Count)==8&&history.Quarantined=="1-9",
                "Hourly metric outcome counts or quarantine boundary failed");
            var json=System.Text.Json.JsonSerializer.Serialize(history);
            Require(!json.Contains("worker-race")&&!json.Contains("worker-dead")&&!json.Contains(provider.ProviderId)&&
                !json.Contains(attempt.ToString()),"Metrics leaked identity reference");
        }
        await using(var db=new AuthDbContext(options))
        {
            var heartbeat=new IdentityWorkerHeartbeatLedger(db);
            var first=Guid.NewGuid();var second=Guid.NewGuid();
            var stamp=clock.Now;
            Require((await heartbeat.ReadAsync(stamp,false,default)).Health=="not-configured"&&
                (await heartbeat.ReadAsync(stamp,true,default)).Health=="unknown","Missing heartbeat state");
            await heartbeat.PulseAsync(first,stamp,false,default);
            await heartbeat.PulseAsync(second,stamp.AddSeconds(-100),false,default);
            var view=await heartbeat.ReadAsync(stamp,true,default);
            Require(view.Health=="observed"&&view.FreshReplicas=="1-9"&&view.StaleReplicas=="1-9","Replica freshness failed");
            await heartbeat.PulseAsync(first,stamp.AddSeconds(1),true,default);
            await heartbeat.PulseAsync(first,stamp,false,default);
            Require((await heartbeat.ReadAsync(stamp.AddSeconds(1),true,default)).Health=="iteration-failed","Heartbeat regression");
            Require((await heartbeat.ReadAsync(stamp.AddMinutes(2),true,default)).Health=="stale","Stopped worker looked live");
            Require((await heartbeat.ReadAsync(stamp.AddDays(2),true,default)).Health=="unknown","Old process looked configured");
            await db.Set<IdentityWorkerHeartbeat>().Where(x=>x.InstanceId==first||x.InstanceId==second).ExecuteDeleteAsync();
        }
        Console.WriteLine("KYC worker smoke passed (CAS lease, restart, stale owner, backoff, dead letter, safe error codes)");
    }
}
