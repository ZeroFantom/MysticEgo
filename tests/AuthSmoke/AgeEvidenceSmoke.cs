using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;
using Result=Models.Autorization.Services.AgeEvidenceLedger.Result;

internal static class AgeEvidenceSmoke
{
    private sealed class Fixture(string issuer):IAgeEvidenceSource
    {
        public string IssuerId=>issuer;
        public AgeSourceObservation? Observation { get; set; }
        public bool Available { get; set; }=true;
        public Task<AgeSourceObservation?> ReadAsync(Guid person,int threshold,int policy,CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if(!Available)throw new InvalidOperationException("Synthetic age source unavailable");
            return Task.FromResult(Observation);
        }
    }

    public static async Task RunProvider(DbContextOptions<AuthDbContext> options,Guid person,Guid user,DateTime now)
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        await using(var db=new AuthDbContext(options))
        {
            // Dedicated disposable fixture only.
            await db.Database.ExecuteSqlRawAsync("DROP TABLE person_age_evidence");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
        }
        var source=new Fixture("synthetic-age");
        var instant=new DateTimeOffset(now);
        var first=new AgeAttestation(person,Guid.NewGuid(),18,AgePredicate.Below,1,instant,instant.AddMinutes(2));
        async Task<Result> Refresh(IAgeEvidenceSource? adapter=null)
        {
            await using var db=new AuthDbContext(options);
            return await new AgeEvidenceLedger(db,adapter??source).RefreshAsync(person,18,1,now,default);
        }
        async Task<AgePredicate> Read(int policy=1,IAgeEvidenceSource? adapter=null)
        {
            await using var db=new AuthDbContext(options);
            return await new AgeEvidenceLedger(db,adapter??source).ReadStoredAsync(person,18,policy,now,default);
        }
        Require(await Read()==AgePredicate.Unknown&&await Refresh()==Result.Unavailable,"Missing evidence granted age");
        source.Observation=new(first with{PersonId=Guid.NewGuid()},1,false);
        Require(await Refresh()==Result.Invalid,"Foreign person evidence accepted");
        source.Observation=new(first with{Threshold=16},1,false);
        Require(await Refresh()==Result.Invalid,"Wrong threshold accepted");
        source.Observation=new(first,1,false);
        Require(await Refresh()==Result.Recorded&&await Refresh()==Result.Unchanged&&
            await Read()==AgePredicate.Below&&await Read(2)==AgePredicate.Unknown,"Persistent evidence or policy binding failed");
        var other=new Fixture("different-issuer"){Observation=source.Observation};
        Require(await Refresh(other)==Result.Conflict&&await Read(adapter:other)==AgePredicate.Unknown,"Issuer switch accepted");
        now=now.AddSeconds(1);
        source.Observation=new(first with{Predicate=AgePredicate.AtLeast},1,false);
        Require(await Refresh()==Result.Conflict,"Conflicting version accepted");
        source.Observation=new(first,2,true);
        var results=await Task.WhenAll(Refresh(),Refresh());
        Require(results.Count(x=>x==Result.Recorded)==1&&results.All(x=>x is Result.Recorded or Result.Unchanged or Result.Conflict)&&
            await Read()==AgePredicate.Unknown,"Concurrent revocation failed");
        source.Observation=new(first,1,false);
        Require(await Refresh()==Result.Stale,"Old evidence replay accepted");
        source.Observation=new(first,3,false);
        Require(await Refresh()==Result.Conflict,"Revoked evidence resurrected");
        now=now.AddSeconds(1);
        var renewed=first with{EvidenceId=Guid.NewGuid(),Predicate=AgePredicate.AtLeast,
            IssuedAt=new DateTimeOffset(now),ExpiresAt=new DateTimeOffset(now.AddMinutes(1))};
        source.Observation=new(renewed,3,false);
        Require(await Refresh()==Result.Recorded&&await Read()==AgePredicate.AtLeast,"Fresh age evidence did not renew");
        source.Available=false;
        var outage=false;
        try{await Refresh();}catch(InvalidOperationException){outage=true;}
        Require(outage,"Source outage treated as successful refresh");
        source.Available=true;
        now=renewed.ExpiresAt.UtcDateTime;
        Require(await Read()==AgePredicate.Unknown&&await Refresh()==Result.Invalid,"Expired evidence accepted");
        var next=renewed with{EvidenceId=Guid.NewGuid(),IssuedAt=new DateTimeOffset(now),ExpiresAt=new DateTimeOffset(now.AddMinutes(1))};
        source.Observation=new(next,4,false);
        Require(await Refresh()==Result.Recorded&&await Read()==AgePredicate.AtLeast,"Renewal after expiry failed");
        await using(var db=new AuthDbContext(options))
        {
            var lifecycle=new KycLifecycleLedger(db);
            var state=await lifecycle.ReadAsync(user,now,default)??throw new Exception("Missing fixture identity");
            Require(await lifecycle.RevokeAsync(user,state.AttemptId!.Value,state.Revision,now,default),"Fixture identity revocation failed");
        }
        Require(await Read()==AgePredicate.Unknown&&await Refresh()==Result.Invalid,"Revoked identity retained age projection");
        Console.WriteLine("Age evidence smoke passed (issuer/person/threshold/policy binding, CAS, renewal, expiry, outage and identity revocation)");
    }
}
