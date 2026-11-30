using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;
using Npgsql;
using System.Security.Cryptography;

internal static class RecoveryPostgresSmoke
{
    public static async Task Run()
    {
        var raw=Environment.GetEnvironmentVariable("MYSTICEGO_AUTH_RECOVERY_TEST_POSTGRES");
        if(string.IsNullOrWhiteSpace(raw))throw new Exception("Disposable recovery database required");
        var connection=new NpgsqlConnectionStringBuilder(raw);
        if(connection.Host!="127.0.0.1"||connection.Port!=55432||
           connection.Database!="mysticego_recovery_ci"||connection.Username!="mystic_test")
            throw new Exception("Dedicated local CI database required");
        await using(var probe=new NpgsqlConnection(connection.ConnectionString))
        {
            await probe.OpenAsync();
            await using var command=new NpgsqlCommand("SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'",probe);
            if(Convert.ToInt64(await command.ExecuteScalarAsync())!=0)throw new Exception("Recovery database must be empty");
        }
        var options=new DbContextOptionsBuilder<AuthDbContext>().UseNpgsql(connection.ConnectionString).Options;
        var now=DateTime.UtcNow;
        var owner=new User{Login="recovery-ci-owner",PasswordHash="unchanged"};
        var reviewer=new User{Login="recovery-ci-reviewer",PasswordHash="fixture"};
        var outsider=new User{Login="recovery-ci-outsider",PasswordHash="fixture"};
        var role=new Role{Code="system.developer",DisplayName="Recovery CI"};
        var session=Guid.NewGuid();var otherSession=Guid.NewGuid();
        using var key=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var wrong=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var pub=Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());
        var wrongPub=Convert.ToBase64String(wrong.ExportSubjectPublicKeyInfo());
        var reviewers=new HashSet<Guid>{reviewer.Id,outsider.Id};
        Guid id;
        await using(var db=new AuthDbContext(options))
        {
            if(!await db.Database.EnsureCreatedAsync())throw new Exception("Fresh fixture schema required");
            db.Users.AddRange(owner,reviewer,outsider);db.Roles.Add(role);await db.SaveChangesAsync();
            db.UserRoles.Add(new UserRole{UserId=reviewer.Id,RoleId=role.Id});
            db.RefreshTokens.AddRange(
                new RefreshToken{UserId=reviewer.Id,SessionId=session,Token="fixture-reviewer",ExpiresAt=now.AddDays(3)},
                new RefreshToken{UserId=outsider.Id,SessionId=otherSession,Token="fixture-outsider",ExpiresAt=now.AddDays(3)});
            await db.SaveChangesAsync();
            // Reproduce the preceding schema only in the verified empty, dedicated fixture database.
            await db.Database.ExecuteSqlRawAsync("DROP TABLE dark_identity_recovery_proofs");
            await db.Database.ExecuteSqlRawAsync("DROP TABLE dark_identity_recovery_reviews");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
            var ledger=new DarkIdentityRecoveryReviewLedger(db,reviewers);
            var reference=Guid.NewGuid();
            if(await ledger.Open(outsider.Id,otherSession,owner.Id,reference,"ci-realm",pub,true,now,default)!=null||
               await ledger.Open(reviewer.Id,session,owner.Id,reference,"ci-realm",pub,false,now,default)!=null)
                throw new Exception("Review intake isolation");
            id=await ledger.Open(reviewer.Id,session,owner.Id,reference,"ci-realm",pub,true,now,default)??throw new Exception("Review not persisted");
            if(await ledger.Open(reviewer.Id,session,owner.Id,reference,"ci-realm",pub,true,now,default)!=null||
               await ledger.Decide(reviewer.Id,session,owner.Id,id,"ci-realm",wrongPub,true,now,default)||
               await ledger.Decide(reviewer.Id,session,owner.Id,id,"other-realm",pub,true,now,default)||
               await ledger.Decide(reviewer.Id,session,owner.Id,id,"ci-realm",pub,true,now.AddHours(25),default))
                throw new Exception("Review binding or expiry failed");
        }
        // Separate contexts represent separate Auth processes. The decision must be consumed once.
        await using(var first=new AuthDbContext(options))
        await using(var second=new AuthDbContext(options))
        {
            var a=new DarkIdentityRecoveryReviewLedger(first,reviewers);
            var b=new DarkIdentityRecoveryReviewLedger(second,reviewers);
            if((await a.Read(reviewer.Id,session,owner.Id,id,"ci-realm",now,default))?.State!="pending")
                throw new Exception("Review did not survive a new context");
            var decisions=await Task.WhenAll(
                a.Decide(reviewer.Id,session,owner.Id,id,"ci-realm",pub,true,now.AddSeconds(1),default),
                b.Decide(reviewer.Id,session,owner.Id,id,"ci-realm",pub,true,now.AddSeconds(1),default));
            if(decisions.Count(x=>x)!=1)throw new Exception("Concurrent review must record exactly one decision");
        }
        DarkIdentityRecoveryReviewLedger.ProofTicket ticket;
        await using(var db=new AuthDbContext(options))
        {
            var ledger=new DarkIdentityRecoveryReviewLedger(db,reviewers);
            ticket=await ledger.BeginProof(reviewer.Id,session,owner.Id,id,"ci-realm",pub,now.AddSeconds(2),default)??throw new Exception("Recovery proof fixture");
        }
        var signature=Convert.ToBase64String(key.SignData(Convert.FromBase64String(ticket.PayloadBase64),HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
        await using(var first=new AuthDbContext(options))
        await using(var second=new AuthDbContext(options))
        {
            var a=new DarkIdentityRecoveryReviewLedger(first,reviewers);
            var b=new DarkIdentityRecoveryReviewLedger(second,reviewers);
            var consumed=await Task.WhenAll(
                a.CompleteProof(reviewer.Id,session,owner.Id,id,"ci-realm",pub,signature,now.AddSeconds(3),default),
                b.CompleteProof(reviewer.Id,session,owner.Id,id,"ci-realm",pub,signature,now.AddSeconds(3),default));
            if(consumed.Count(x=>x)!=1)throw new Exception("Concurrent recovery proof must be consumed once");
        }
        await using(var db=new AuthDbContext(options))
        {
            var ledger=new DarkIdentityRecoveryReviewLedger(db,reviewers);
            if((await ledger.Read(reviewer.Id,session,owner.Id,id,"ci-realm",now.AddSeconds(2),default))?.State!="identity-reviewed"||
               await ledger.Read(outsider.Id,otherSession,owner.Id,id,"ci-realm",now,default)!=null||
               await db.DarkIdentityKeys.AnyAsync()||await db.DarkIdentityChallenges.AnyAsync()||
               await db.RefreshTokens.CountAsync()!=2||
               await db.Users.Where(x=>x.Id==owner.Id).Select(x=>x.PasswordHash).SingleAsync()!="unchanged")
                throw new Exception("Review altered credentials or violated isolation");
            var pending=await ledger.Open(reviewer.Id,session,owner.Id,Guid.NewGuid(),"ci-realm",pub,true,now.AddSeconds(3),default)??throw new Exception("Revocation fixture");
            await db.RefreshTokens.Where(t=>t.SessionId==session).ExecuteDeleteAsync();
            if(await ledger.Decide(reviewer.Id,session,owner.Id,pending,"ci-realm",pub,true,now.AddSeconds(4),default))
                throw new Exception("Revoked operator session accepted");
        }
        await RefreshReplaySmoke.RunPostgres(options);
        await WorkloadTrustSmoke.RunProvider(options);
        await TotpSmoke.RunProvider(options);
        await DarkIdentityRootSmoke.RunProvider(options);
        await PasskeySmoke.RunProvider(options);
        await PersonAccountBindingSmoke.RunProvider(options);
        Console.WriteLine("PostgreSQL recovery review: additive schema, replay, separate contexts, concurrent decision, expiry, revoked session and unchanged credentials passed");
    }
}
