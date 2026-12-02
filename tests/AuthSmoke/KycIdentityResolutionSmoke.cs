using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;
using Result=Models.Autorization.Services.KycIdentityResolutionLedger.Result;

internal static class KycIdentityResolutionSmoke
{
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        var user=new User{Login="kyc-resolution-owner",PasswordHash="fixture"};
        var reviewer=new User{Login="kyc-resolution-reviewer",PasswordHash="fixture"};
        var outsider=new User{Login="kyc-resolution-outsider",PasswordHash="fixture"};
        var role=new Role{Code="system.developer",DisplayName="Fixture"};
        var session=Guid.NewGuid();var outsideSession=Guid.NewGuid();
        var now=DateTime.UtcNow;
        var provider=new SyntheticKycProvider(()=>new DateTimeOffset(now));
        Guid attempt;
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        await using(var db=new AuthDbContext(options))
        {
            await db.Database.ExecuteSqlRawAsync("DROP TABLE kyc_identity_decisions");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
            db.Users.AddRange(user,reviewer,outsider);
            var existingRole=await db.Roles.SingleOrDefaultAsync(r=>r.Code=="system.developer");
            if(existingRole is null)db.Roles.Add(role);else role=existingRole;
            await db.SaveChangesAsync();
            db.UserRoles.Add(new UserRole{UserId=reviewer.Id,RoleId=role.Id});
            db.RefreshTokens.AddRange(new RefreshToken{UserId=reviewer.Id,SessionId=session,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.AddDays(1)},
                new RefreshToken{UserId=outsider.Id,SessionId=outsideSession,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.AddDays(1)});
            await db.SaveChangesAsync();
            var lifecycle=new KycLifecycleLedger(db);
            attempt=await lifecycle.StartAsync(user.Id,0,now,default)??throw new Exception("Missing attempt");
            Require(await new KycReconciliationLedger(db,provider).AttachAsync(user.Id,attempt,now,default)
                ==KycReconciliationLedger.Result.Recorded,"Missing evidence binding");
            Require(await lifecycle.ReviewAsync(user.Id,attempt,1,now,default),"Review fixture failed");
        }
        var allowed=new HashSet<Guid>{reviewer.Id,outsider.Id};
        var caseId=Guid.NewGuid();
        async Task<Result> Approve(Guid actor,Guid sid,long version,Guid? person=null,Guid? reviewCase=null)
        {
            await using var db=new AuthDbContext(options);
            return await new KycIdentityResolutionLedger(db,allowed).ApproveAsync(actor,sid,user.Id,attempt,2,
                reviewCase??caseId,version,person,now,now.AddDays(1),default);
        }
        Require(await Approve(reviewer.Id,session,2)==Result.Invalid,"Unapproved evidence accepted");
        now=now.AddSeconds(1);
        Require(provider.Advance(attempt,KycProviderOutcome.Approved),"Provider fixture approval failed");
        await using(var db=new AuthDbContext(options))
            Require(await new KycReconciliationLedger(db,provider).ReconcileAsync(user.Id,attempt,now,default)
                ==KycReconciliationLedger.Result.Recorded,"Evidence reconcile failed");
        Require(await Approve(outsider.Id,outsideSession,2)==Result.Invalid&&
            await Approve(reviewer.Id,Guid.NewGuid(),2)==Result.Invalid&&
            await Approve(reviewer.Id,session,1)==Result.Invalid,"Unauthorized reviewer, session or stale version accepted");
        Require(await Approve(reviewer.Id,session,2,Guid.NewGuid())==Result.DuplicateOrConflict,
            "Unbound caller-selected PersonId accepted");
        Require(await Approve(reviewer.Id,session,2)==Result.Recorded,"Independent decision was not committed");
        Require(await Approve(reviewer.Id,session,2)!=Result.Recorded,"Decision replay accepted");
        Guid canonical;
        await using(var db=new AuthDbContext(options))
        {
            var decision=await db.Set<KycIdentityDecision>().AsNoTracking().SingleAsync(d=>d.AttemptId==attempt);
            canonical=decision.PersonId;
            Require(decision.ReviewerId==reviewer.Id&&decision.EvidenceVersion==2&&
                await db.Set<PersonAccountBinding>().AnyAsync(b=>b.UserId==user.Id&&b.PersonId==canonical)&&
                (await new KycLifecycleLedger(db).ReadAsync(user.Id,now,default))?.State==KycLifecycleLedger.Verified&&
                !await db.RefreshTokens.AnyAsync(t=>t.UserId==user.Id),"Decision/binding/status atomicity or session boundary");
        }
        var instant=new DateTimeOffset(now);
        var age=new AgeAttestation(canonical,Guid.NewGuid(),18,AgePredicate.Below,1,instant,instant.AddDays(1));
        Require(AgeAssurancePolicy.Evaluate(age,canonical,18,1,instant)==AgePredicate.Below&&
            AgeAssurancePolicy.Evaluate(age with{Predicate=AgePredicate.AtLeast},canonical,18,1,instant)==AgePredicate.AtLeast&&
            AgeAssurancePolicy.Evaluate(age,canonical,18,1,instant.AddDays(1))==AgePredicate.Unknown&&
            AgeAssurancePolicy.Evaluate(age,canonical,16,1,instant)==AgePredicate.Unknown&&
            AgeAssurancePolicy.Evaluate(age,canonical,18,2,instant)==AgePredicate.Unknown&&
            AgeAssurancePolicy.Evaluate(age,Guid.NewGuid(),18,1,instant)==AgePredicate.Unknown&&
            AgeAssurancePolicy.Evaluate(null,canonical,18,1,instant)==AgePredicate.Unknown,
            "Age evidence boundary failed");
        await AgeEvidenceSmoke.RunProvider(options,canonical,user.Id,now);
        await KycRecoverySmoke.RunProvider(options,user.Id,canonical,reviewer.Id,session,now.AddMinutes(5));
        Console.WriteLine("KYC identity resolution and age predicate smoke passed (reviewer, evidence, canonical binding, replay, threshold/expiry)");
    }
}
