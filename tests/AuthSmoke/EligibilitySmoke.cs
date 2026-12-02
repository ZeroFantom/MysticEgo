using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;
using Result=Models.Autorization.Services.EligibilityEngine.Result;

internal static class EligibilitySmoke
{
    private sealed class Clock(DateTime now):TimeProvider
    {
        public DateTime Now { get; set; }=now;
        public override DateTimeOffset GetUtcNow()=>new(Now);
    }
    private sealed class AgeSource:IAgeEvidenceSource
    {
        public string IssuerId=>"eligibility-fixture";
        public AgeSourceObservation? Observation { get; set; }
        public Task<AgeSourceObservation?> ReadAsync(Guid person,int threshold,int policy,CancellationToken ct)
            =>Task.FromResult(Observation);
    }
    private sealed class PolicySource:IEligibilityPolicySource
    {
        public EligibilityPolicyEvidence? Evidence { get; set; }
        public Func<Task>? BeforeReturn { get; set; }
        public async Task<EligibilityPolicyEvidence?> ReadAsync(Guid user,Guid person,EligibilityPolicy policy,CancellationToken ct)
        {
            if(BeforeReturn is not null)await BeforeReturn();
            return Evidence;
        }
    }

    public static async Task RunProvider(DbContextOptions<AuthDbContext> options,Guid user,Guid person,
        IKycProvider provider,DateTime now)
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        var clock=new Clock(now);
        var age=new AgeSource();
        var legal=new PolicySource();
        // Fictional test policies only. No age or region decision for the actual product.
        var game=new EligibilityPolicy(EligibilityEngine.GameEnter,1,"fixture-region",16,1,true,false);
        var finance=new EligibilityPolicy(EligibilityEngine.FinanceInitiate,1,"fixture-region",18,2,true,true);
        var policies=new Dictionary<string,EligibilityPolicy>{{game.Capability,game},{finance.Capability,finance}};
        var instant=new DateTimeOffset(now);
        AgeAttestation Attest(int threshold,AgePredicate predicate)=>new(person,Guid.NewGuid(),threshold,predicate,threshold==18?2:1,instant,instant.AddMinutes(2));
        var gameAge=Attest(16,AgePredicate.AtLeast);var financeAge=Attest(18,AgePredicate.Below);
        EligibilityPolicyEvidence Proof(EligibilityPolicy p,bool capacity=true)=>new(user,person,p.Capability,p.Revision,p.Region,
            true,true,capacity,instant,instant.AddMinutes(2));
        async Task<Result> Check(string capability,Guid? account=null)
        {
            await using var db=new AuthDbContext(options);
            return await new EligibilityEngine(db,provider,age,legal,policies,clock).CheckAsync(account??user,capability,default);
        }
        async Task Record(AgeAttestation evidence,long version)
        {
            age.Observation=new(evidence,version,false);
            await using var db=new AuthDbContext(options);
            Require(await new AgeEvidenceLedger(db,age).RefreshAsync(person,evidence.Threshold,evidence.PolicyRevision,clock.Now,default)
                ==AgeEvidenceLedger.Result.Recorded,"Age fixture recording failed");
        }
        Require(await Check("unknown")==Result.Denied&&await Check(game.Capability)==Result.Denied,"Missing policy/evidence allowed");
        await Record(gameAge,1);
        legal.Evidence=Proof(game,false);
        Require(await Check(game.Capability)==Result.Allowed&&await Check(game.Capability,Guid.NewGuid())==Result.Denied,
            "Game policy or account isolation failed");
        legal.Evidence=Proof(game) with{ConsentSatisfied=false};
        Require(await Check(game.Capability)==Result.Denied,"Missing consent allowed");
        legal.Evidence=Proof(game) with{RegionAllowed=false};
        Require(await Check(game.Capability)==Result.Denied,"Region denial ignored");
        legal.Evidence=Proof(finance);
        await Record(financeAge,1);
        Require(await Check(finance.Capability)==Result.Denied,"Below-threshold financial access allowed");
        clock.Now=now.AddSeconds(1);
        var adult=financeAge with{EvidenceId=Guid.NewGuid(),Predicate=AgePredicate.AtLeast,IssuedAt=new DateTimeOffset(clock.Now)};
        await Record(adult,2);
        legal.Evidence=Proof(finance,false);
        Require(await Check(finance.Capability)==Result.Denied,"Missing financial capacity allowed");
        legal.Evidence=Proof(finance);
        Require(await Check(finance.Capability)==Result.Allowed,"Valid synthetic financial policy denied");
        age.Observation=new(adult,3,true);
        Require(await Check(finance.Capability)==Result.Denied,"Live revocation ignored");
        age.Observation=new(adult,2,false);
        legal.Evidence=Proof(game);
        Require(await Check(finance.Capability)==Result.Denied,"Cross-purpose evidence accepted");
        legal.Evidence=Proof(finance);
        // A revocation racing with external reads must fail the final database check.
        legal.BeforeReturn=async()=>{
            await using var db=new AuthDbContext(options);
            await db.Set<PersonAgeEvidence>().Where(a=>a.PersonId==person&&a.Threshold==18&&a.PolicyRevision==2)
                .ExecuteUpdateAsync(s=>s.SetProperty(a=>a.Revoked,true));
        };
        Require(await Check(finance.Capability)==Result.Denied,"Concurrent revocation ignored");
        legal.BeforeReturn=null;
        Console.WriteLine("Eligibility smoke passed (separate purposes, live sources, consent/capacity, region and concurrent revocation)");
    }
}
