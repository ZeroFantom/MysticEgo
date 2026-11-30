using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;

internal static class KycRecoverySmoke
{
    private sealed class ReplacementProvider(SyntheticKycProvider fixture):IKycProvider
    {
        public string ProviderId=>"synthetic-replacement";
        public Task<KycProviderSession> StartAsync(Guid attempt,CancellationToken ct)=>fixture.StartAsync(attempt,ct);
        public Task<KycProviderObservation?> ReadAsync(Guid attempt,string reference,CancellationToken ct)=>fixture.ReadAsync(attempt,reference,ct);
    }

    public static async Task RunProvider(DbContextOptions<AuthDbContext> options,Guid user,Guid person,Guid reviewer,Guid session,DateTime now)
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        Guid old;long revision;int sessions;int keys;int passkeys;
        await using(var db=new AuthDbContext(options))
        {
            await db.Database.ExecuteSqlRawAsync("DROP TABLE kyc_recovery_decisions");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
            var state=await db.Set<AccountKycState>().AsNoTracking().SingleAsync(s=>s.UserId==user);
            Require(state.State==KycLifecycleLedger.Revoked,"Recovery fixture must be revoked");
            old=state.AttemptId;revision=state.Revision;
            sessions=await db.RefreshTokens.CountAsync(t=>t.UserId==user);
            keys=await db.DarkIdentityKeys.CountAsync(k=>k.UserId==user);
            passkeys=await db.Set<AccountPasskey>().CountAsync(k=>k.UserId==user);
            Require(await new KycLifecycleLedger(db).StartAsync(user,revision,now,default)==null,"Ordinary restart bypassed revocation");
        }
        var allowed=new HashSet<Guid>{reviewer};
        var caseId=Guid.NewGuid();
        async Task<Guid?> Reopen(Guid actor,Guid sid,Guid canonical,long expected)
        {
            await using var db=new AuthDbContext(options);
            return await new KycRecoveryLedger(db,allowed).ReopenAsync(actor,sid,user,canonical,old,expected,caseId,now,default);
        }
        Require(await Reopen(user,session,person,revision)==null&&await Reopen(reviewer,Guid.NewGuid(),person,revision)==null&&
            await Reopen(reviewer,session,Guid.NewGuid(),revision)==null&&await Reopen(reviewer,session,person,revision-1)==null,
            "Unauthorized, foreign or stale reopening accepted");
        var next=await Reopen(reviewer,session,person,revision)??throw new Exception("Recovery not reopened");
        Require(next!=old&&await Reopen(reviewer,session,person,revision)==null,"Recovery replay accepted");
        var fixture=new SyntheticKycProvider(()=>new DateTimeOffset(now));
        var adapter=new ReplacementProvider(fixture);
        await using(var db=new AuthDbContext(options))
        {
            var state=await new KycLifecycleLedger(db).ReadAsync(user,now,default);
            Require(state?.State==KycLifecycleLedger.Pending&&state.AttemptId==next&&state.Revision==revision+1&&
                state.VerifiedUntilUtc==null,"Recovery issued verified state");
            Require(await db.Set<KycRecoveryDecision>().AnyAsync(r=>r.CaseId==caseId&&r.PersonId==person&&r.NewAttemptId==next)&&
                await db.Set<PersonAccountBinding>().AnyAsync(b=>b.UserId==user&&b.PersonId==person)&&
                !await db.Set<PersonAgeEvidence>().AnyAsync(a=>a.PersonId==person&&!a.Revoked),"Recovery binding or age invalidation failed");
            Require(await new KycReconciliationLedger(db,adapter).AttachAsync(user,next,now,default)==KycReconciliationLedger.Result.Recorded,
                "New provider session failed");
            Require(await new KycLifecycleLedger(db).ReviewAsync(user,next,revision+1,now,default),"Recovery review failed");
        }
        now=now.AddSeconds(1);
        Require(fixture.Advance(next,KycProviderOutcome.Approved),"Recovery approval fixture missing");
        await using(var db=new AuthDbContext(options))
            Require(await new KycReconciliationLedger(db,adapter).ReconcileAsync(user,next,now,default)==KycReconciliationLedger.Result.Recorded,
                "Replacement evidence failed");
        await using(var db=new AuthDbContext(options))
        {
            var ledger=new KycIdentityResolutionLedger(db,allowed);
            Require(await ledger.ApproveAsync(reviewer,session,user,next,revision+2,Guid.NewGuid(),2,null,now,now.AddDays(1),default)
                ==KycIdentityResolutionLedger.Result.DuplicateOrConflict,"Recovery allocated a second PersonId");
            Require(await ledger.ApproveAsync(reviewer,session,user,next,revision+2,Guid.NewGuid(),2,person,now,now.AddDays(1),default)
                ==KycIdentityResolutionLedger.Result.Recorded,"Reviewed same-person renewal failed");
        }
        await using(var db=new AuthDbContext(options))
        {
            Require(await db.Set<PersonAccountBinding>().CountAsync(b=>b.UserId==user)==1&&
                await db.Set<PersonAccountBinding>().AnyAsync(b=>b.UserId==user&&b.PersonId==person)&&
                await db.Set<KycIdentityDecision>().AnyAsync(d=>d.AttemptId==next&&d.PersonId==person)&&
                !await db.Set<PersonAgeEvidence>().AnyAsync(a=>a.PersonId==person&&!a.Revoked)&&
                await db.RefreshTokens.CountAsync(t=>t.UserId==user)==sessions&&
                await db.DarkIdentityKeys.CountAsync(k=>k.UserId==user)==keys&&
                await db.Set<AccountPasskey>().CountAsync(k=>k.UserId==user)==passkeys,"Recovery changed credential or identity boundary");
        }
        await EligibilitySmoke.RunProvider(options,user,person,adapter,now);
        Console.WriteLine("KYC recovery smoke passed (authorized reopen, replay, same-person replacement provider, no credential restoration)");
    }
}
