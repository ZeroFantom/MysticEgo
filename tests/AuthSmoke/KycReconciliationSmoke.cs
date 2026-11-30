using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;
using Result=Models.Autorization.Services.KycReconciliationLedger.Result;

internal static class KycReconciliationSmoke
{
    private sealed class OverrideProvider(IKycProvider source):IKycProvider
    {
        public string ProviderId=>source.ProviderId;
        public KycProviderObservation? Override { get; set; }
        public Task<KycProviderSession> StartAsync(Guid attempt,CancellationToken ct)=>source.StartAsync(attempt,ct);
        public Task<KycProviderObservation?> ReadAsync(Guid attempt,string reference,CancellationToken ct)
            =>Override is null?source.ReadAsync(attempt,reference,ct):Task.FromResult<KycProviderObservation?>(Override);
    }

    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        var user=new User{Login="kyc-reconcile-owner",PasswordHash="fixture"};
        var other=new User{Login="kyc-reconcile-other",PasswordHash="fixture"};
        var now=DateTime.UtcNow;
        var fixture=new SyntheticKycProvider(()=>new DateTimeOffset(now));
        var adapter=new OverrideProvider(fixture);
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        Guid attempt;
        await using(var db=new AuthDbContext(options))
        {
            // Dedicated disposable fixture only.
            await db.Database.ExecuteSqlRawAsync("DROP TABLE kyc_provider_evidence");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
            db.Users.AddRange(user,other);await db.SaveChangesAsync();
            attempt=await new KycLifecycleLedger(db).StartAsync(user.Id,0,now,default)
                ??throw new Exception("KYC attempt fixture missing");
        }
        async Task<Result> Call(Func<KycReconciliationLedger,Task<Result>> action)
        {
            await using var db=new AuthDbContext(options);
            return await action(new KycReconciliationLedger(db,adapter));
        }
        Require(await Call(l=>l.AttachAsync(other.Id,attempt,now,default))==Result.Invalid&&
            await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Invalid,"Unbound or foreign attempt accepted");
        Require(await Call(l=>l.AttachAsync(user.Id,attempt,now,default))==Result.Recorded&&
            await Call(l=>l.AttachAsync(user.Id,attempt,now,default))==Result.Unchanged,"Durable session correlation failed");
        var session=await fixture.StartAsync(attempt,default);
        Require(await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Recorded&&
            await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Unchanged,"Initial observation replay was not idempotent");
        var original=await fixture.ReadAsync(attempt,session.ProviderReference,default)??throw new Exception("Observation missing");
        now=now.AddSeconds(1);
        Require(fixture.Advance(attempt,KycProviderOutcome.Approved),"Approval fixture missing");
        var results=await Task.WhenAll(Call(l=>l.ReconcileAsync(user.Id,attempt,now,default)),
            Call(l=>l.ReconcileAsync(user.Id,attempt,now,default)));
        Require(results.Count(x=>x==Result.Recorded)==1&&results.All(x=>x is Result.Recorded or Result.Unchanged or Result.Conflict),
            "Concurrent reconciliation failed CAS");
        var approved=await fixture.ReadAsync(attempt,session.ProviderReference,default)??throw new Exception("Approval missing");
        adapter.Override=original;
        Require(await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Stale,"Old provider version accepted");
        adapter.Override=approved with{Outcome=KycProviderOutcome.Declined};
        Require(await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Conflict,"Conflicting same version accepted");
        adapter.Override=approved with{Version=3,ProviderReference="foreign"};
        Require(await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Invalid,"Foreign reference accepted");
        adapter.Override=approved with{Version=3,AttemptId=Guid.NewGuid()};
        Require(await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Invalid,"Foreign attempt accepted");
        adapter.Override=approved with{Version=3,ObservedAt=new DateTimeOffset(now.AddMinutes(1))};
        Require(await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Invalid,"Future observation accepted");
        adapter.Override=approved with{Version=3,Outcome=KycProviderOutcome.Pending};
        Require(await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Conflict,"Terminal result regressed");
        adapter.Override=null;
        fixture.SetAvailable(false);
        var outage=false;
        try{await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default));}
        catch(InvalidOperationException){outage=true;}
        Require(outage,"Provider outage was silently accepted");
        fixture.SetAvailable(true);
        now=now.AddSeconds(1);
        Require(fixture.Advance(attempt,KycProviderOutcome.Revoked)&&
            await Call(l=>l.ReconcileAsync(user.Id,attempt,now,default))==Result.Recorded,"Revocation evidence not recorded");
        await using(var db=new AuthDbContext(options))
        {
            var evidence=await db.Set<KycProviderEvidence>().AsNoTracking().SingleAsync(x=>x.AttemptId==attempt);
            Require(evidence.UserId==user.Id&&evidence.Version==3&&evidence.Outcome==(int)KycProviderOutcome.Revoked&&
                evidence.ProviderReference==session.ProviderReference,"Evidence did not persist correctly");
            var ledger=new KycLifecycleLedger(db);
            Require((await ledger.ReadAsync(user.Id,now,default))?.State==KycLifecycleLedger.Pending&&
                !await db.Set<PersonAccountBinding>().AnyAsync(x=>x.UserId==user.Id)&&
                !await db.RefreshTokens.AnyAsync(x=>x.UserId==user.Id),"Provider evidence granted authority");
            Require(await ledger.RejectAsync(user.Id,attempt,1,now,default),"Fixture rejection failed");
            Require(await ledger.StartAsync(user.Id,2,now.AddSeconds(1),default)!=null,"Fixture renewal failed");
        }
        Require(await Call(l=>l.ReconcileAsync(user.Id,attempt,now.AddSeconds(2),default))==Result.Invalid,
            "Previous attempt evidence accepted after renewal");
        await KycWebhookSmoke.RunProvider(options);
        Console.WriteLine("KYC reconciliation smoke passed (durable correlation, CAS, replay/order, reference, outage and authority isolation)");
    }
}
