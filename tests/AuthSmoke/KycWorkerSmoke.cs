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
        var clock=new Clock(now);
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
        var claims=await Task.WhenAll(Claim(),Claim());
        Require(claims.Count(x=>x is not null)==1,"Multiple workers claimed same lease");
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
        Console.WriteLine("KYC worker smoke passed (CAS lease, restart, stale owner, backoff, dead letter, safe error codes)");
    }
}
