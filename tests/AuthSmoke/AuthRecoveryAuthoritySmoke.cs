using System.Security.Cryptography;
using Npgsql;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Data;

internal static class AuthRecoveryAuthoritySmoke
{
    public static async Task Run()
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception("Recovery authority: "+msg);}
        var raw=Environment.GetEnvironmentVariable("MYSTICEGO_RECOVERY_AUTHORITY_TEST_POSTGRES");
        if(string.IsNullOrWhiteSpace(raw))throw new Exception("Dedicated authority fixture required.");
        var supplied=new NpgsqlConnectionStringBuilder(raw);
        if(supplied.Host!="127.0.0.1"||supplied.Port!=55433||supplied.Database!="mysticego_recovery_authority_ci"||supplied.Username!="mystic_test")
            throw new Exception("Dedicated independent CI database required.");
        if(supplied.SslMode!=SslMode.VerifyFull||string.IsNullOrWhiteSpace(supplied.RootCertificate)||
            !Path.IsPathFullyQualified(supplied.RootCertificate)||!File.Exists(supplied.RootCertificate))
            throw new Exception("Dedicated authority fixture requires VerifyFull and a disposable CA.");
        var cs=new NpgsqlConnectionStringBuilder{Host="127.0.0.1",Port=55433,Database="mysticego_recovery_authority_ci",
            Username="mystic_test",Password=supplied.Password,Pooling=false,Timeout=5,CommandTimeout=15,
            SslMode=SslMode.VerifyFull,RootCertificate=supplied.RootCertificate}.ConnectionString;
        await using var store=NpgsqlDataSource.Create(cs);
        await using(var tls=store.CreateCommand("SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()"))
            Require(await tls.ExecuteScalarAsync() is true,"independent store did not negotiate TLS");
        await using(var setup=store.CreateCommand("SELECT count(*) FROM pg_namespace WHERE nspname='recovery_authority'"))
            Require(Convert.ToInt64(await setup.ExecuteScalarAsync())==0,"fixture must be fresh");
        // Real login accounts, not simulated permission flags or SET ROLE for runtime tests.
        var secret=Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
        async Task Exec(NpgsqlDataSource ds,string sql)
        {await using var cmd=ds.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        await Exec(store,"""
            CREATE ROLE mystic_recovery_owner NOLOGIN;
            CREATE ROLE mystic_recovery_reader NOLOGIN;
            CREATE ROLE mystic_recovery_publisher NOLOGIN;
            CREATE ROLE mystic_recovery_mutator NOLOGIN;
            CREATE ROLE fixture_auth_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            CREATE ROLE fixture_auth_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            CREATE ROLE fixture_attester LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            CREATE ROLE fixture_publisher LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            CREATE ROLE fixture_mutator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            GRANT mystic_recovery_mutator TO fixture_mutator;
            GRANT mystic_recovery_reader TO fixture_attester;
            GRANT mystic_recovery_publisher TO fixture_publisher;
            REVOKE ALL ON DATABASE mysticego_recovery_authority_ci FROM PUBLIC;
            GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_attester,fixture_publisher,fixture_mutator;
            REVOKE ALL ON SCHEMA public FROM PUBLIC;
            """);
        foreach(var role in new[]{"fixture_auth_runtime","fixture_auth_migrator","fixture_attester","fixture_publisher","fixture_mutator"})
            await Exec(store,"ALTER ROLE "+role+" PASSWORD '"+secret+"'");
        // The exact reference SQL is embedded in the smoke project and exercised, not duplicated.
        var assembly=typeof(AuthRecoveryAuthoritySmoke).Assembly;
        using(var stream=assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.Sql")??
            throw new Exception("Recovery authority provisioning resource missing."))
        using(var reader=new StreamReader(stream))
            await Exec(store,await reader.ReadToEndAsync());
        using(var stream=assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.Runtime.Sql")??
            throw new Exception("Recovery runtime window migration missing."))
        using(var reader=new StreamReader(stream))
            await Exec(store,await reader.ReadToEndAsync());
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('fixture',0,NULL),('foreign',0,NULL)");
        await Exec(store,"CREATE DATABASE mysticego_auth_role_ci");
        await Exec(store,"REVOKE ALL ON DATABASE mysticego_auth_role_ci FROM PUBLIC; GRANT CONNECT ON DATABASE mysticego_auth_role_ci TO fixture_auth_runtime,fixture_auth_migrator");
        NpgsqlDataSource Login(string db,string role)=>NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(cs){
            Database=db,Username=role,Password=secret,Pooling=false}.ConnectionString);
        await using var attester=Login(supplied.Database,"fixture_attester");
        await using var publisher=Login(supplied.Database,"fixture_publisher");
        await using var mutator=Login(supplied.Database,"fixture_mutator");
        await using var authAdmin=NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(cs){Database="mysticego_auth_role_ci"}.ConnectionString);
        await using var runtime=Login("mysticego_auth_role_ci","fixture_auth_runtime");
        await using var migrator=Login("mysticego_auth_role_ci","fixture_auth_migrator");
        await Exec(authAdmin,"REVOKE ALL ON SCHEMA public FROM PUBLIC; CREATE SCHEMA auth AUTHORIZATION fixture_auth_migrator; GRANT USAGE ON SCHEMA auth TO fixture_auth_runtime");
        await Exec(migrator,"CREATE TABLE auth.fixture_account(id integer PRIMARY KEY,active boolean NOT NULL); GRANT SELECT,INSERT,UPDATE,DELETE ON auth.fixture_account TO fixture_auth_runtime");
        await Exec(runtime,"INSERT INTO auth.fixture_account VALUES (1,false); UPDATE auth.fixture_account SET active=true WHERE id=1");
        async Task Denied(NpgsqlDataSource ds,string statement)
        {
            try{await Exec(ds,statement);}
            catch(PostgresException e) when(e.SqlState=="42501"){return;}
            throw new Exception("Expected PostgreSQL permission denial.");
        }
        await Denied(runtime,"CREATE TABLE auth.bypass(id integer)");
        await Denied(runtime,"ALTER TABLE auth.fixture_account ADD COLUMN bypass integer");
        await Denied(runtime,"DROP TABLE auth.fixture_account");
        await Denied(runtime,"TRUNCATE auth.fixture_account");
        await AuthPostgresStorageFenceSmoke.Run(store,cs,secret);
        await Denied(attester,"UPDATE recovery_authority.realm_state SET generation=0");
        await Denied(attester,"SELECT recovery_authority.advance_generation('fixture',0,NULL)");
        await Denied(publisher,"SELECT * FROM recovery_authority.realm_state");
        await Denied(publisher,"UPDATE recovery_authority.realm_state SET generation=0");
        await Denied(publisher,"DELETE FROM recovery_authority.realm_state");
        await Denied(publisher,"CREATE TABLE recovery_authority.bypass(id integer)");
        foreach(var role in new[]{"fixture_auth_runtime","fixture_auth_migrator"})
        {
            await using var wrongDb=Login(supplied.Database,role);
            await Denied(wrongDb,"SELECT 1");
        }
        foreach(var role in new[]{"fixture_attester","fixture_publisher","fixture_mutator"})
        {
            await using var wrongDb=Login("mysticego_auth_role_ci",role);
            await Denied(wrongDb,"SELECT 1");
        }
        await Exec(store,"CREATE ROLE fixture_recovery_consumer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"+secret+"'; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_recovery_consumer; GRANT USAGE ON SCHEMA recovery_authority TO fixture_recovery_consumer; GRANT EXECUTE ON FUNCTION recovery_authority.consume_challenge(text,bigint,text,text) TO fixture_recovery_consumer");
        await using var consumerStore=Login(supplied.Database,"fixture_recovery_consumer");
        var consumer=new AuthRecoveryAuthority(consumerStore);
        var authority=new AuthRecoveryAuthority(attester);
        var writer=new AuthRecoveryAuthority(publisher);
        var oldBytes=RandomNumberGenerator.GetBytes(64);
        var newBytes=RandomNumberGenerator.GetBytes(64);
        string Hash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes));
        using var signer=RSA.Create(2048);using var verifier=RSA.Create();
        verifier.ImportSubjectPublicKeyInfo(signer.ExportSubjectPublicKeyInfo(),out _);
        var challenge=AuthRecoveryAuthority.NewChallenge();
        Require(await authority.AttestAsync("fixture",challenge,signer)==null,"initial state attested");
        Require(!await writer.AdvanceAsync("missing",0,Hash(oldBytes)),"missing realm created");
        Require(await writer.AdvanceAsync("fixture",0,Hash(oldBytes)),"first checkpoint failed");
        var old=(await authority.AttestAsync("fixture",challenge,signer))!;
        bool Verify(AuthRecoveryAuthority.FreshEvidence proof,string nonce,long floor,byte[] bytes,DateTimeOffset? now=null)=>
            AuthRecoveryAuthority.Verify(proof,"fixture",nonce,floor,now??DateTimeOffset.UtcNow,verifier,bytes);
        Require(Verify(old,challenge,1,oldBytes),"first proof invalid");
        Require(!Verify(old,AuthRecoveryAuthority.NewChallenge(),1,oldBytes),"challenge replay accepted");
        Require(!Verify(old,challenge,1,newBytes),"substituted envelope accepted");
        Require(!Verify(old,challenge,1,oldBytes,DateTimeOffset.FromUnixTimeSeconds(old.IssuedUnix+31)),"expired proof accepted");
        Require(!Verify(old,challenge,1,oldBytes,DateTimeOffset.FromUnixTimeSeconds(old.IssuedUnix-3)),"future proof accepted");
        Require(!Verify(old with{Realm="foreign"},challenge,1,oldBytes),"foreign proof accepted");
        Require(!Verify(old with{Generation=2},challenge,2,oldBytes),"forged generation accepted");
        // Two independent connections contend for the same generation. Exactly one wins.
        var results=await Task.WhenAll(writer.AdvanceAsync("fixture",1,null),writer.AdvanceAsync("fixture",1,null));
        Require(results.Count(x=>x)==1,"concurrent CAS not atomic");
        var restarted=new AuthRecoveryAuthority(attester);
        Require((await restarted.ReadAsync("fixture")) is {Generation:2,EnvelopeSha256:null},"invalidation not durable");
        Require(await restarted.AttestAsync("fixture",AuthRecoveryAuthority.NewChallenge(),signer)==null,"invalidated state signed");
        Require(!await writer.AdvanceAsync("fixture",1,Hash(oldBytes)),"stale writer accepted");
        Require(await writer.AdvanceAsync("fixture",2,Hash(newBytes)),"publish new state failed");
        var nonce2=AuthRecoveryAuthority.NewChallenge();
        var current=(await restarted.AttestAsync("fixture",nonce2,signer))!;
        Require(current.Generation==3&&Verify(current,nonce2,3,newBytes),"current proof invalid");
        Require(!await consumer.VerifyAndConsumeAsync(current,"fixture",nonce2,3,verifier,oldBytes),"wrong envelope consumed challenge");
        var consumption=await Task.WhenAll(
            consumer.VerifyAndConsumeAsync(current,"fixture",nonce2,3,verifier,newBytes),
            consumer.VerifyAndConsumeAsync(current,"fixture",nonce2,3,verifier,newBytes));
        Require(consumption.Count(x=>x)==1,"challenge consumption not single-use");
        Require(!await new AuthRecoveryAuthority(consumerStore).VerifyAndConsumeAsync(current,"fixture",nonce2,3,verifier,newBytes),"challenge revived after restart");
        Require(!await consumer.VerifyAndConsumeAsync(old,"fixture",challenge,1,verifier,oldBytes),"stale proof accepted by authority");
        await Denied(attester,"SELECT recovery_authority.consume_challenge('fixture',3,NULL,NULL)");
        await Denied(publisher,"SELECT recovery_authority.consume_challenge('fixture',3,NULL,NULL)");
        await Denied(consumerStore,"DELETE FROM recovery_authority.consumed_challenge");
        await Denied(consumerStore,"SELECT recovery_authority.advance_generation('fixture',3,NULL)");
        Require(!Verify(old,challenge,3,oldBytes),"old generation accepted");
        Require(!Verify(old,nonce2,1,oldBytes),"old challenge accepted");
        Require((await restarted.ReadAsync("foreign")) is {Generation:0,EnvelopeSha256:null},"cross realm modification");
        await Denied(mutator,"SELECT * FROM recovery_authority.realm_state");
        await Denied(mutator,"SELECT recovery_authority.advance_generation('fixture',3,NULL)");
        await Denied(mutator,"DELETE FROM recovery_authority.pending_mutation");
        await Denied(publisher,"SELECT recovery_authority.begin_mutation('fixture',gen_random_uuid())");
        // Use a separate disposable SQLite Auth model, not an actual deployment.
        var dir=Directory.CreateTempSubdirectory("auth-mutation-fixture-").FullName;
        try
        {
            var options=new DbContextOptionsBuilder<AuthDbContext>().UseSqlite(
                new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder{DataSource=Path.Combine(dir,"auth.db"),Pooling=false}.ConnectionString).Options;
            var user=new User{Login="fixture-one",PasswordHash="fixture"};
            var other=new User{Login="fixture-two",PasswordHash="fixture"};
            var session=Guid.NewGuid();var otherSession=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
            {
                await db.Database.EnsureCreatedAsync();
                db.Users.AddRange(user,other);
                await db.SaveChangesAsync();
                db.RefreshTokens.AddRange(new RefreshToken{UserId=user.Id,SessionId=session,Token="fixture-one",ExpiresAt=DateTime.UtcNow.AddDays(1)},
                    new RefreshToken{UserId=other.Id,SessionId=otherSession,Token="fixture-two",ExpiresAt=DateTime.UtcNow.AddDays(1)});
                await db.SaveChangesAsync();
            }
            var guard=new AuthRecoveryMutationGuard(mutator,"fixture");
            var operation=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
            {
                var outcome=await guard.RevokeSessionAsync(db,user.Id,session,operation);
                Require(outcome.SessionsRemoved==1&&outcome.AuthorityConfirmed,"session revoke not confirmed");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.SessionId==session)&&
                    await db.RefreshTokens.AnyAsync(x=>x.SessionId==otherSession),"session isolation failed");
                Require(!await guard.BeginAsync(operation),"completed operation replay accepted");
                Require((await authority.ReadAsync("fixture")) is {Generation:4,EnvelopeSha256:null},"revoke did not invalidate backup");
                Require(await authority.AttestAsync("fixture",AuthRecoveryAuthority.NewChallenge(),signer)==null,"revoked backup attested");
                // Wrong owner cannot revoke another account's session.
                var wrong=await guard.RevokeSessionAsync(db,user.Id,otherSession,Guid.NewGuid());
                Require(wrong.SessionsRemoved==0&&await db.RefreshTokens.AnyAsync(x=>x.SessionId==otherSession),"wrong owner revoked session");
                Require(await writer.AdvanceAsync("fixture",5,Hash(newBytes)),"completed mutation blocked new publication");
                // Denied admission must never mutate Auth.
                var blocked=new AuthRecoveryMutationGuard(mutator,"missing");
                var rejected=false;
                try{await blocked.RevokeSessionAsync(db,other.Id,otherSession,Guid.NewGuid());}
                catch(InvalidOperationException e) when(e.Message=="Recovery mutation admission denied."){rejected=true;}
                Require(rejected&&await db.RefreshTokens.AnyAsync(x=>x.SessionId==otherSession),"failed admission mutated Auth");
            }
            // Revoke-all and the commit receipt must survive an authority completion failure.
            var failedCompletion=Guid.NewGuid();
            var anotherSession=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
            {
                db.RefreshTokens.Add(new RefreshToken{UserId=other.Id,SessionId=anotherSession,
                    Token="fixture-three",ExpiresAt=DateTime.UtcNow.AddDays(1)});
                await db.SaveChangesAsync();
            }
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await using var db=new AuthDbContext(options);
                var denied=false;
                try{await guard.RevokeAllSessionsAsync(db,other.Id,failedCompletion);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"completion failure not surfaced");
            }
            finally
            {
                await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");
            }
            var restartedGuard=new AuthRecoveryMutationGuard(mutator,"fixture");
            await using(var fresh=new AuthDbContext(options))
            {
                Require(!await fresh.RefreshTokens.AnyAsync(x=>x.UserId==other.Id),"committed revoke-all lost");
                var receipt=await fresh.Set<AuthRecoveryMutationReceipt>().AsNoTracking().SingleAsync(x=>x.OperationId==failedCompletion);
                Require(receipt.Realm=="fixture"&&receipt.Kind=="revoke-all-sessions"&&receipt.SessionsRemoved==2,"transactional receipt mismatch");
                Require((await authority.ReadAsync("fixture")) is {Generation:7,EnvelopeSha256:null},"revoke-all did not invalidate");
                Require(!await writer.AdvanceAsync("fixture",7,Hash(newBytes)),"published before reconciliation");
                Require(!await restartedGuard.ReconcileCommittedAsync(fresh,Guid.NewGuid()),"unknown receipt accepted");
                Require(!await new AuthRecoveryMutationGuard(mutator,"foreign").ReconcileCommittedAsync(fresh,failedCompletion),
                    "cross-realm receipt accepted");
                Require(await restartedGuard.ReconcileCommittedAsync(fresh,failedCompletion),"committed receipt not reconciled");
                Require(!await restartedGuard.ReconcileCommittedAsync(fresh,failedCompletion),"duplicate completion accepted");
                Require(await writer.AdvanceAsync("fixture",7,Hash(newBytes)),"publication still blocked after reconciliation");
            }
            const string passwordRealm = "password-fixture";
            await Exec(store, "INSERT INTO recovery_authority.realm_state VALUES ('password-fixture',0,NULL)");
            Require(await writer.AdvanceAsync(passwordRealm, 0, Hash(oldBytes)), "password checkpoint setup");
            var passwordGuard = new AuthRecoveryMutationGuard(mutator, passwordRealm);
            var passwordOperation = Guid.NewGuid();
            var hasher = new Models.Autorization.Security.BCryptPasswordHasher();
            const string oldPassword = "Fixture-old!2026";
            const string newPassword = "Fixture-new!2026";
            var token = Guid.NewGuid();
            await using (var db = new AuthDbContext(options))
            {
                var account = await db.Users.SingleAsync(x => x.Id == user.Id);
                account.PasswordHash = hasher.Hash(oldPassword);
                db.RefreshTokens.Add(new RefreshToken
                {
                    UserId = user.Id, SessionId = token, Token = "password-session",
                    ExpiresAt = DateTime.UtcNow.AddDays(1)
                });
                await db.SaveChangesAsync();
            }
            using var cache = new Microsoft.Extensions.Caching.Memory.MemoryCache(
                new Microsoft.Extensions.Caching.Memory.MemoryCacheOptions());
            var authOptions = new Models.Autorization.Configuration.AuthorizationOptions();
            Models.Autorization.Services.UserService PasswordService(AuthDbContext db) =>
                new(db, hasher, new Models.Autorization.Services.AccessResolver(db, cache, authOptions), authOptions,
                    Microsoft.Extensions.Logging.Abstractions.NullLogger<Models.Autorization.Services.UserService>.Instance);
            await using (var db = new AuthDbContext(options))
            {
                try
                {
                    await PasswordService(db).ChangePasswordSelfGuardedAsync(user.Id, "wrong", newPassword,
                        passwordGuard, passwordOperation);
                    throw new Exception("Wrong current password accepted.");
                }
                catch (Models.Autorization.Internal.AuthAuthException) { }
            }
            Require((await authority.ReadAsync(passwordRealm)) is { Generation: 1, EnvelopeSha256: not null },
                "invalid password invalidated a valid checkpoint");
            await using (var db = new AuthDbContext(options))
            {
                var outcome = await PasswordService(db).ChangePasswordSelfGuardedAsync(user.Id, oldPassword, newPassword,
                    passwordGuard, passwordOperation);
                Require(outcome is (true, true), "guarded password change not confirmed");
            }
            await using (var db = new AuthDbContext(options))
            {
                var account = await db.Users.AsNoTracking().SingleAsync(x => x.Id == user.Id);
                Require(hasher.Verify(newPassword, account.PasswordHash), "new password not committed");
                Require(!await db.RefreshTokens.AnyAsync(x => x.SessionId == token), "prior session survived");
                var receipt = await db.Set<AuthRecoveryMutationReceipt>().SingleAsync(x => x.OperationId == passwordOperation);
                Require(receipt.Kind == "change-password" && receipt.SessionsRemoved == 1, "password receipt mismatch");
            }
            Require((await authority.ReadAsync(passwordRealm)) is { Generation: 2, EnvelopeSha256: null },
                "password change did not invalidate checkpoint");

            Require(await writer.AdvanceAsync(passwordRealm, 2, Hash(newBytes)), "admin reset checkpoint setup");
            var adminOperation = Guid.NewGuid();
            const string resetPassword = "Fixture-reset!2026";
            await using (var db = new AuthDbContext(options))
            {
                try
                {
                    await PasswordService(db).ChangePasswordAdminGuardedAsync(other.Id, user.Id, resetPassword,
                        passwordGuard, adminOperation);
                    throw new Exception("Unrelated caller reset another account.");
                }
                catch (Models.Autorization.Internal.ForbiddenException) { }
            }
            Require((await authority.ReadAsync(passwordRealm)) is { Generation: 3, EnvelopeSha256: not null },
                "denied administrator reset invalidated a valid checkpoint");

            var resetSession = Guid.NewGuid();
            var callerSession = Guid.NewGuid();
            await using (var db = new AuthDbContext(options))
            {
                var target = await db.Users.SingleAsync(x => x.Id == user.Id);
                target.CreatedByUserId = other.Id;
                db.RefreshTokens.AddRange(
                    new RefreshToken { UserId = user.Id, SessionId = resetSession, Token = "reset-target", ExpiresAt = DateTime.UtcNow.AddDays(1) },
                    new RefreshToken { UserId = other.Id, SessionId = callerSession, Token = "reset-caller", ExpiresAt = DateTime.UtcNow.AddDays(1) });
                await db.SaveChangesAsync();
            }
            await Exec(store, "REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await using var db = new AuthDbContext(options);
                try
                {
                    await PasswordService(db).ChangePasswordAdminGuardedAsync(other.Id, user.Id, resetPassword,
                        passwordGuard, adminOperation);
                    throw new Exception("Administrator reset completion failure was hidden.");
                }
                catch (PostgresException e) when (e.SqlState == "42501") { }
            }
            finally
            {
                await Exec(store, "GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");
            }
            await using (var db = new AuthDbContext(options))
            {
                var account = await db.Users.AsNoTracking().SingleAsync(x => x.Id == user.Id);
                Require(hasher.Verify(resetPassword, account.PasswordHash), "administrator reset not committed");
                Require(!await db.RefreshTokens.AnyAsync(x => x.SessionId == resetSession) &&
                    await db.RefreshTokens.AnyAsync(x => x.SessionId == callerSession), "administrator reset session isolation");
                var receipt = await db.Set<AuthRecoveryMutationReceipt>().AsNoTracking()
                    .SingleAsync(x => x.OperationId == adminOperation);
                Require(receipt.Kind == "admin-reset-password" && receipt.SessionsRemoved == 1, "administrator reset receipt mismatch");
                Require(!await writer.AdvanceAsync(passwordRealm, 4, Hash(newBytes)), "administrator reset allowed publication before reconciliation");
                Require(await new AuthRecoveryMutationGuard(mutator, passwordRealm)
                    .ReconcileCommittedAsync(db, adminOperation), "administrator reset receipt could not be reconciled");
                Require(await writer.AdvanceAsync(passwordRealm, 4, Hash(newBytes)), "administrator reset blocked publication after reconciliation");
            }

            var deactivationOperation = Guid.NewGuid();
            var deactivatedSession = Guid.NewGuid();
            await using (var db = new AuthDbContext(options))
            {
                db.RefreshTokens.Add(new RefreshToken
                {
                    UserId = user.Id, SessionId = deactivatedSession, Token = "deactivate-target",
                    ExpiresAt = DateTime.UtcNow.AddDays(1)
                });
                await db.SaveChangesAsync();
            }
            await using (var db = new AuthDbContext(options))
            {
                try
                {
                    await PasswordService(db).SetActiveGuardedAsync(user.Id, other.Id, false,
                        passwordGuard, deactivationOperation);
                    throw new Exception("Unrelated caller deactivated another account.");
                }
                catch (Models.Autorization.Internal.ForbiddenException) { }
            }
            Require((await authority.ReadAsync(passwordRealm)) is { Generation: 5, EnvelopeSha256: not null },
                "denied deactivation invalidated a valid checkpoint");

            await Exec(store, "REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await using var db = new AuthDbContext(options);
                try
                {
                    await PasswordService(db).SetActiveGuardedAsync(other.Id, user.Id, false,
                        passwordGuard, deactivationOperation);
                    throw new Exception("Account deactivation completion failure was hidden.");
                }
                catch (PostgresException e) when (e.SqlState == "42501") { }
            }
            finally
            {
                await Exec(store, "GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");
            }
            Require(await authority.AttestAsync(passwordRealm, AuthRecoveryAuthority.NewChallenge(), signer) is null,
                "prior checkpoint remained eligible after account deactivation");
            await using (var db = new AuthDbContext(options))
            {
                Require(!await db.Users.AnyAsync(x => x.Id == user.Id && x.IsActive), "deactivation not committed");
                Require(!await db.RefreshTokens.AnyAsync(x => x.SessionId == deactivatedSession) &&
                    await db.RefreshTokens.AnyAsync(x => x.SessionId == callerSession), "deactivation session isolation");
                var receipt = await db.Set<AuthRecoveryMutationReceipt>().AsNoTracking()
                    .SingleAsync(x => x.OperationId == deactivationOperation);
                Require(receipt.Kind == "deactivate-account" && receipt.SessionsRemoved == 1, "deactivation receipt mismatch");
                Require(!await writer.AdvanceAsync(passwordRealm, 6, Hash(newBytes)), "publication allowed before deactivation reconciliation");
                Require(await new AuthRecoveryMutationGuard(mutator, passwordRealm)
                    .ReconcileCommittedAsync(db, deactivationOperation), "deactivation receipt could not be reconciled");
                Require(await authority.AttestAsync(passwordRealm, AuthRecoveryAuthority.NewChallenge(), signer) is null,
                    "reconciliation restored eligibility of a pre-deactivation checkpoint");
                Require(await writer.AdvanceAsync(passwordRealm, 6, Hash(newBytes)), "publication blocked after deactivation reconciliation");
            }

            var reactivationOperation = Guid.NewGuid();
            await using (var db = new AuthDbContext(options))
            {
                var outcome = await PasswordService(db).SetActiveGuardedAsync(other.Id, user.Id, true,
                    passwordGuard, reactivationOperation);
                Require(outcome is (true, true), "guarded reactivation not confirmed");
            }
            await using (var db = new AuthDbContext(options))
            {
                Require(await db.Users.AnyAsync(x => x.Id == user.Id && x.IsActive), "reactivation not committed");
                Require(!await db.RefreshTokens.AnyAsync(x => x.SessionId == deactivatedSession), "reactivation revived an old session");
                var receipt = await db.Set<AuthRecoveryMutationReceipt>().AsNoTracking()
                    .SingleAsync(x => x.OperationId == reactivationOperation);
                Require(receipt.Kind == "reactivate-account" && receipt.SessionsRemoved == 0, "reactivation receipt mismatch");
                Require(!await passwordGuard.BeginAsync(deactivationOperation), "deactivation operation replay accepted");
            }
            Require((await authority.ReadAsync(passwordRealm)) is { Generation: 8, EnvelopeSha256: null },
                "reactivation did not invalidate the checkpoint");

            // Dedicated role-revocation pilot. Existing public role APIs remain unchanged.
            const string roleRealm="role-fixture";
            await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('role-fixture',0,NULL)");
            Require(await writer.AdvanceAsync(roleRealm,0,Hash(oldBytes)),"role checkpoint setup");
            var roleGuard=new AuthRecoveryMutationGuard(mutator,roleRealm);
            var extraRole=new Role{Code="fixture-extra",DisplayName="Fixture extra",Priority=1};
            var primaryRole=new Role{Code="fixture-primary",DisplayName="Fixture primary",Priority=2};
            var adminRole=new Role{Code="fixture-admin",DisplayName="Fixture admin",Priority=100};
            var permission=new Permission{Code="system.bypass",DisplayName="Fixture bypass"};
            var roleSession=Guid.NewGuid();
            var roleOperation=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
            {
                db.Roles.AddRange(extraRole,primaryRole,adminRole);
                db.Permissions.Add(permission);await db.SaveChangesAsync();
                db.RolePermissions.Add(new RolePermission{RoleId=adminRole.Id,PermissionId=permission.Id});
                db.UserRoles.AddRange(new UserRole{UserId=other.Id,RoleId=adminRole.Id},
                    new UserRole{UserId=user.Id,RoleId=extraRole.Id},
                    new UserRole{UserId=user.Id,RoleId=primaryRole.Id,IsPrimary=true});
                db.RefreshTokens.Add(new RefreshToken{UserId=user.Id,SessionId=roleSession,Token="role-target",ExpiresAt=DateTime.UtcNow.AddDays(1)});
                await db.SaveChangesAsync();
            }
            Models.Autorization.Services.RoleService Roles(AuthDbContext db)=>
                new(db,new Models.Autorization.Services.AccessResolver(db,cache,authOptions),
                    Microsoft.Extensions.Logging.Abstractions.NullLogger<Models.Autorization.Services.RoleService>.Instance);
            async Task RejectRole(Guid actor,Guid target,int role)
            {
                await using var db=new AuthDbContext(options);
                try{await Roles(db).UnassignRoleGuardedAsync(actor,target,role,roleGuard,Guid.NewGuid());}
                catch(Models.Autorization.Internal.ForbiddenException){return;}
                throw new Exception("Unsafe role removal admitted.");
            }
            await RejectRole(user.Id,other.Id,adminRole.Id);
            await RejectRole(other.Id,user.Id,primaryRole.Id);
            await RejectRole(other.Id,other.Id,adminRole.Id);
            Require((await authority.ReadAsync(roleRealm)) is {Generation:1,EnvelopeSha256:not null},"denied role mutation invalidated checkpoint");
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await using var db=new AuthDbContext(options);
                var denied=false;
                try{await Roles(db).UnassignRoleGuardedAsync(other.Id,user.Id,extraRole.Id,roleGuard,roleOperation);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"role completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(!await db.UserRoles.AnyAsync(x=>x.UserId==user.Id&&x.RoleId==extraRole.Id)&&
                    await db.UserRoles.AnyAsync(x=>x.UserId==user.Id&&x.RoleId==primaryRole.Id),"role removal isolation");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.SessionId==roleSession)&&
                    await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"role session isolation");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==roleOperation&&x.Kind=="unassign-role"&&x.SessionsRemoved==1),"role receipt missing");
                Require(!await writer.AdvanceAsync(roleRealm,2,Hash(newBytes)),"role mutation allowed premature publication");
                Require(await new AuthRecoveryMutationGuard(mutator,roleRealm).ReconcileCommittedAsync(db,roleOperation),"role reconciliation failed");
                Require(await writer.AdvanceAsync(roleRealm,2,Hash(newBytes)),"role reconciliation did not unblock publication");
            }

            var hiddenRole=new Role{Code="fixture-hidden",DisplayName="Fixture hidden",IsHidden=true,Priority=1};
            var systemRole=new Role{Code="fixture-system",DisplayName="Fixture system",IsSystem=true,Priority=1};
            var grantSession=Guid.NewGuid();
            var grantOperation=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
            {
                db.Roles.AddRange(hiddenRole,systemRole);
                db.RefreshTokens.Add(new RefreshToken{UserId=user.Id,SessionId=grantSession,Token="role-grant-target",ExpiresAt=DateTime.UtcNow.AddDays(1)});
                await db.SaveChangesAsync();
            }
            async Task RejectAssignment(Guid actor,Guid target,int role)
            {
                await using var db=new AuthDbContext(options);
                try{await Roles(db).AssignRoleGuardedAsync(actor,target,role,roleGuard,Guid.NewGuid());}
                catch(Models.Autorization.Internal.ForbiddenException){return;}
                throw new Exception("Unsafe role assignment admitted.");
            }
            await RejectAssignment(user.Id,other.Id,extraRole.Id);
            await RejectAssignment(other.Id,other.Id,extraRole.Id);
            await RejectAssignment(other.Id,user.Id,adminRole.Id);
            await RejectAssignment(other.Id,user.Id,hiddenRole.Id);
            await RejectAssignment(other.Id,user.Id,systemRole.Id);
            Require((await authority.ReadAsync(roleRealm)) is {Generation:3,EnvelopeSha256:not null},"denied assignment invalidated checkpoint");
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await using var db=new AuthDbContext(options);
                var denied=false;
                try{await Roles(db).AssignRoleGuardedAsync(other.Id,user.Id,extraRole.Id,roleGuard,grantOperation);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"assignment completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.UserRoles.AnyAsync(x=>x.UserId==user.Id&&x.RoleId==extraRole.Id&&!x.IsPrimary&&x.AssignedByUserId==other.Id),"ordinary assignment not committed");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.SessionId==grantSession)&&
                    await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"assignment session isolation");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==grantOperation&&x.Kind=="assign-role"&&x.SessionsRemoved==1),"assignment receipt missing");
                Require(!await writer.AdvanceAsync(roleRealm,4,Hash(newBytes)),"assignment allowed premature publication");
                Require(await new AuthRecoveryMutationGuard(mutator,roleRealm).ReconcileCommittedAsync(db,grantOperation),"assignment reconciliation failed");
                Require(await writer.AdvanceAsync(roleRealm,4,Hash(newBytes)),"assignment reconciliation blocked publication");
            }
            await using(var db=new AuthDbContext(options))
                Require(await Roles(db).AssignRoleGuardedAsync(other.Id,user.Id,extraRole.Id,roleGuard,Guid.NewGuid()) is (false,false),"duplicate assignment was a mutation");
            Require((await authority.ReadAsync(roleRealm)) is {Generation:5,EnvelopeSha256:not null},"duplicate assignment invalidated checkpoint");

            var third=new User{Login="fixture-third",PasswordHash="fixture"};
            var oldPermission=new Permission{Code="fixture.read",DisplayName="Fixture read"};
            var newPermission=new Permission{Code="fixture.write",DisplayName="Fixture write"};
            var restrictedPermission=new Permission{Code="fixture.system",DisplayName="Fixture system",IsSystem=true};
            var pSession=Guid.NewGuid();var pSession2=Guid.NewGuid();var permissionOperation=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
            {
                db.Users.Add(third);db.Permissions.AddRange(oldPermission,newPermission,restrictedPermission);
                await db.SaveChangesAsync();
                db.RolePermissions.Add(new RolePermission{RoleId=extraRole.Id,PermissionId=oldPermission.Id});
                db.UserRoles.Add(new UserRole{UserId=third.Id,RoleId=extraRole.Id});
                db.RefreshTokens.AddRange(new RefreshToken{UserId=user.Id,SessionId=pSession,Token="permission-target-one",ExpiresAt=DateTime.UtcNow.AddDays(1)},
                    new RefreshToken{UserId=third.Id,SessionId=pSession2,Token="permission-target-two",ExpiresAt=DateTime.UtcNow.AddDays(1)});
                await db.SaveChangesAsync();
            }
            async Task RejectPermissions(Guid actor,int role,int[] ids)
            {
                await using var db=new AuthDbContext(options);
                try{await Roles(db).ReplacePermissionsGuardedAsync(actor,role,ids,roleGuard,Guid.NewGuid());}
                catch(Models.Autorization.Internal.ForbiddenException){return;}
                throw new Exception("Unsafe role permissions admitted.");
            }
            await RejectPermissions(user.Id,extraRole.Id,[newPermission.Id]);
            await RejectPermissions(other.Id,adminRole.Id,[]);
            await RejectPermissions(other.Id,systemRole.Id,[]);
            await RejectPermissions(other.Id,hiddenRole.Id,[]);
            await RejectPermissions(other.Id,extraRole.Id,[permission.Id]);
            await RejectPermissions(other.Id,extraRole.Id,[restrictedPermission.Id]);
            await using(var db=new AuthDbContext(options))
                Require(await Roles(db).ReplacePermissionsGuardedAsync(other.Id,extraRole.Id,[oldPermission.Id],roleGuard,Guid.NewGuid()) is (false,false),"unchanged permissions were mutated");
            Require((await authority.ReadAsync(roleRealm)) is {Generation:5,EnvelopeSha256:not null},"denied/no-op permissions invalidated checkpoint");
            // Warm both user caches before the mutation.
            await using(var db=new AuthDbContext(options))
            {
                var access=new Models.Autorization.Services.AccessResolver(db,cache,authOptions);
                Require((await access.GetUserAccessAsync(user.Id)).PermissionIds.Contains(oldPermission.Id),"first cache fixture");
                Require((await access.GetUserAccessAsync(third.Id)).PermissionIds.Contains(oldPermission.Id),"second cache fixture");
            }
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await using var db=new AuthDbContext(options);
                var denied=false;
                try{await Roles(db).ReplacePermissionsGuardedAsync(other.Id,extraRole.Id,[newPermission.Id],roleGuard,permissionOperation);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"permission completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.RolePermissions.AnyAsync(x=>x.RoleId==extraRole.Id&&x.PermissionId==newPermission.Id)&&
                    !await db.RolePermissions.AnyAsync(x=>x.RoleId==extraRole.Id&&x.PermissionId==oldPermission.Id),"role permission replacement not committed");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.SessionId==pSession||x.SessionId==pSession2)&&
                    await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"multi-account permission session isolation");
                var access=new Models.Autorization.Services.AccessResolver(db,cache,authOptions);
                foreach(var member in new[]{user.Id,third.Id})
                {
                    var updated=await access.GetUserAccessAsync(member);
                    Require(updated.PermissionIds.Contains(newPermission.Id)&&!updated.PermissionIds.Contains(oldPermission.Id),"stale permission cache");
                }
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==permissionOperation&&x.Kind=="replace-role-permissions"&&x.SessionsRemoved==2),"permission receipt missing");
                Require(!await writer.AdvanceAsync(roleRealm,6,Hash(newBytes)),"permission mutation allowed premature publication");
                Require(await new AuthRecoveryMutationGuard(mutator,roleRealm).ReconcileCommittedAsync(db,permissionOperation),"permission reconciliation failed");
                Require(await writer.AdvanceAsync(roleRealm,6,Hash(newBytes)),"permission reconciliation blocked publication");
            }

            var definitionOperation=Guid.NewGuid();var deleteOperation=Guid.NewGuid();
            var dSession=Guid.NewGuid();var dSession2=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
            {
                db.RefreshTokens.AddRange(new RefreshToken{UserId=user.Id,SessionId=dSession,Token="definition-target-one",ExpiresAt=DateTime.UtcNow.AddDays(1)},
                    new RefreshToken{UserId=third.Id,SessionId=dSession2,Token="definition-target-two",ExpiresAt=DateTime.UtcNow.AddDays(1)});
                await db.SaveChangesAsync();
            }
            async Task RejectDefinition(Func<Models.Autorization.Services.RoleService,Task<(bool Changed,bool AuthorityConfirmed)>> action)
            {
                await using var db=new AuthDbContext(options);
                try{await action(Roles(db));}
                catch(Models.Autorization.Internal.ForbiddenException){return;}
                throw new Exception("Unsafe role definition mutation admitted.");
            }
            await RejectDefinition(r=>r.DeleteRoleGuardedAsync(other.Id,primaryRole.Id,roleGuard,Guid.NewGuid()));
            await RejectDefinition(r=>r.DeleteRoleGuardedAsync(other.Id,systemRole.Id,roleGuard,Guid.NewGuid()));
            await RejectDefinition(r=>r.DeleteRoleGuardedAsync(other.Id,hiddenRole.Id,roleGuard,Guid.NewGuid()));
            await RejectDefinition(r=>r.DeleteRoleGuardedAsync(other.Id,adminRole.Id,roleGuard,Guid.NewGuid()));
            await RejectDefinition(r=>r.DeleteRoleGuardedAsync(user.Id,extraRole.Id,roleGuard,Guid.NewGuid()));
            await RejectDefinition(r=>r.UpdateRoleGuardedAsync(other.Id,extraRole.Id,new(){Priority=100},roleGuard,Guid.NewGuid()));
            await RejectDefinition(r=>r.UpdateRoleGuardedAsync(other.Id,extraRole.Id,new(){IsHidden=true},roleGuard,Guid.NewGuid()));
            await using(var db=new AuthDbContext(options))
                Require(await Roles(db).UpdateRoleGuardedAsync(other.Id,extraRole.Id,new(){DisplayName="Fixture extra"},roleGuard,Guid.NewGuid()) is (false,false),"no-op definition changed");
            Require((await authority.ReadAsync(roleRealm)) is {Generation:7,EnvelopeSha256:not null},"denied definition invalidated checkpoint");
            await using(var db=new AuthDbContext(options))
                Require(await Roles(db).UpdateRoleGuardedAsync(other.Id,extraRole.Id,new(){DisplayName="Fixture updated",Priority=3},roleGuard,definitionOperation) is (true,true),"definition not confirmed");
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Roles.AnyAsync(x=>x.Id==extraRole.Id&&x.DisplayName=="Fixture updated"&&x.Priority==3),"definition not committed");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.SessionId==dSession||x.SessionId==dSession2)&&await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"definition session isolation");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==definitionOperation&&x.Kind=="update-role-definition"&&x.SessionsRemoved==2),"definition receipt missing");
                Require(await writer.AdvanceAsync(roleRealm,8,Hash(newBytes)),"definition blocked publication");
                db.RefreshTokens.Add(new RefreshToken{UserId=third.Id,SessionId=dSession2,Token="deletion-target",ExpiresAt=DateTime.UtcNow.AddDays(1)});
                await db.SaveChangesAsync();
            }
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await using var db=new AuthDbContext(options);
                var denied=false;
                try{await Roles(db).DeleteRoleGuardedAsync(other.Id,extraRole.Id,roleGuard,deleteOperation);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"delete completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(!await db.Roles.AnyAsync(x=>x.Id==extraRole.Id)&&!await db.UserRoles.AnyAsync(x=>x.RoleId==extraRole.Id)&&
                    !await db.RolePermissions.AnyAsync(x=>x.RoleId==extraRole.Id),"deleted role relationships survived");
                Require(await db.UserRoles.AnyAsync(x=>x.UserId==user.Id&&x.RoleId==primaryRole.Id&&x.IsPrimary),"primary role lost");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.SessionId==dSession2)&&await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"deletion session isolation");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==deleteOperation&&x.Kind=="delete-role"&&x.SessionsRemoved==1),"deletion receipt missing");
                Require(!await writer.AdvanceAsync(roleRealm,10,Hash(newBytes)),"deletion allowed premature publication");
                Require(await new AuthRecoveryMutationGuard(mutator,roleRealm).ReconcileCommittedAsync(db,deleteOperation),"deletion reconciliation failed");
                Require(await writer.AdvanceAsync(roleRealm,10,Hash(newBytes)),"deletion reconciliation blocked publication");
            }

            var createOperation=Guid.NewGuid();
            var createRequest=new Models.Autorization.Contracts.Requests.CreateRoleRequest{
                Code="fixture-created",DisplayName="Fixture created",Priority=1,PermissionIds=[newPermission.Id]};
            async Task RejectCreation(Guid actor,Models.Autorization.Contracts.Requests.CreateRoleRequest request)
            {
                await using var db=new AuthDbContext(options);
                try{await Roles(db).CreateRoleGuardedAsync(actor,request,roleGuard,Guid.NewGuid());}
                catch(Models.Autorization.Internal.ForbiddenException){return;}
                throw new Exception("Unsafe role creation admitted.");
            }
            await RejectCreation(user.Id,createRequest);
            await RejectCreation(other.Id,new(){Code="system.fixture",DisplayName="Reserved",Priority=1});
            await RejectCreation(other.Id,new(){Code="fixture-hidden-new",DisplayName="Hidden",Priority=1,IsHidden=true});
            await RejectCreation(other.Id,new(){Code="fixture-high",DisplayName="High",Priority=100});
            await RejectCreation(other.Id,new(){Code="fixture-privileged",DisplayName="Privileged",Priority=1,PermissionIds=[permission.Id]});
            await RejectCreation(other.Id,new(){Code="fixture-restricted",DisplayName="Restricted",Priority=1,PermissionIds=[restrictedPermission.Id]});
            Require((await authority.ReadAsync(roleRealm)) is {Generation:11,EnvelopeSha256:not null},"denied creation invalidated checkpoint");
            // First confirm admission failure leaves neither role nor links nor receipt.
            await using(var db=new AuthDbContext(options))
            {
                var denied=false;
                try{await Roles(db).CreateRoleGuardedAsync(other.Id,createRequest,new AuthRecoveryMutationGuard(mutator,"missing"),Guid.NewGuid());}
                catch(InvalidOperationException e) when(e.Message=="Recovery mutation admission denied."){denied=true;}
                Require(denied&&!await db.Roles.AnyAsync(x=>x.Code==createRequest.Code),"failed admission created role");
            }
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await using var db=new AuthDbContext(options);
                var denied=false;
                try{await Roles(db).CreateRoleGuardedAsync(other.Id,createRequest,roleGuard,createOperation);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"creation completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                var created=await db.Roles.AsNoTracking().SingleAsync(x=>x.Code==createRequest.Code);
                Require(!created.IsSystem&&!created.IsHidden&&created.CreatedByUserId==other.Id&&created.Priority==1,"ordinary role invalid");
                Require(await db.RolePermissions.CountAsync(x=>x.RoleId==created.Id)==1&&
                    await db.RolePermissions.AnyAsync(x=>x.RoleId==created.Id&&x.PermissionId==newPermission.Id),"initial permissions not atomic");
                Require(!await db.UserRoles.AnyAsync(x=>x.RoleId==created.Id)&&
                    await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"creation changed account grants or session");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==createOperation&&x.Kind=="create-role"&&x.SessionsRemoved==0),"creation receipt missing");
                Require(!await writer.AdvanceAsync(roleRealm,12,Hash(newBytes)),"creation allowed premature publication");
                Require(await new AuthRecoveryMutationGuard(mutator,roleRealm).ReconcileCommittedAsync(db,createOperation),"creation reconciliation failed");
                Require(await writer.AdvanceAsync(roleRealm,12,Hash(newBytes)),"creation reconciliation blocked publication");
            }
            await using(var db=new AuthDbContext(options))
            {
                var denied=false;
                try{await Roles(db).CreateRoleGuardedAsync(other.Id,createRequest,roleGuard,Guid.NewGuid());}
                catch(Models.Autorization.Internal.ValidationException){denied=true;}
                Require(denied,"duplicate role code accepted");
            }
            Require((await authority.ReadAsync(roleRealm)) is {Generation:13,EnvelopeSha256:not null},"duplicate creation invalidated checkpoint");

            // Guarded passkey lifecycle with a real synthetic WebAuthn attestation.
            const string pkRealm="passkey-guard-fixture",pkOrigin="https://passkey-guard.example.invalid";
            const string pkRp="passkey-guard.example.invalid",pkPassword="synthetic-passkey-password";
            await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('passkey-guard-fixture',0,NULL)");
            Require(await writer.AdvanceAsync(pkRealm,0,Hash(oldBytes)),"passkey checkpoint setup");
            var pkGuard=new AuthRecoveryMutationGuard(mutator,pkRealm);
            var pkUser=new User{Login="guarded-passkey-user",PasswordHash=hasher.Hash(pkPassword)};
            var pkSession=Guid.NewGuid();var pkNow=DateTimeOffset.UtcNow;
            using var pkKey=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var pkId=RandomNumberGenerator.GetBytes(32);
            var pkHash=Convert.ToHexString(SHA256.HashData(pkId)).ToLowerInvariant();
            await using(var db=new AuthDbContext(options))
            {
                db.Users.Add(pkUser);
                db.RefreshTokens.Add(new RefreshToken{UserId=pkUser.Id,SessionId=pkSession,Token="guarded-passkey-session",ExpiresAt=pkNow.UtcDateTime.AddDays(1)});
                await db.SaveChangesAsync();
            }
            Models.Autorization.Services.PasskeyLedger.Ticket pkTicket;
            await using(var db=new AuthDbContext(options))
                pkTicket=await new Models.Autorization.Services.PasskeyLedger(db,hasher,pkRealm,pkOrigin)
                    .BeginAsync(pkUser.Id,pkSession,pkPassword,true,pkNow,default)??throw new Exception("passkey setup denied");
            var pkProof=PasskeyCryptoSmoke.Registration(pkTicket,pkKey,pkId,pkOrigin,pkRp);
            async Task<bool> RegisterPk(string password)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.PasskeyLedger(db,hasher,pkRealm,pkOrigin)
                    .CompleteRegistrationGuardedAsync(pkUser.Id,pkSession,pkTicket.Id,password,pkProof,pkNow,pkGuard);
            }
            Require(!await RegisterPk("wrong"),"wrong passkey password accepted");
            Require((await authority.ReadAsync(pkRealm)) is {Generation:1,EnvelopeSha256:not null},"invalid registration invalidated checkpoint");
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await RegisterPk(pkPassword);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"passkey registration admission failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(!await db.Set<AccountPasskey>().AnyAsync(x=>x.UserId==pkUser.Id),"denied registration created key");
                Require(await db.Set<PasskeyCeremony>().AnyAsync(x=>x.Id==pkTicket.Id&&!x.Consumed),"denied registration consumed proof");
            }
            Require(await RegisterPk(pkPassword),"guarded passkey registration failed");
            Require(!await RegisterPk(pkPassword),"guarded registration replay accepted");
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<AccountPasskey>().AnyAsync(x=>x.UserId==pkUser.Id&&x.CredentialHash==pkHash&&x.RevokedUtc==null),"registered key missing");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==pkTicket.Id&&x.Kind=="register-passkey"&&x.SessionsRemoved==1),"registration receipt missing");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==pkUser.Id),"registration did not revoke session");
                Require(await writer.AdvanceAsync(pkRealm,2,Hash(newBytes)),"registration blocked publication");
                pkNow=pkNow.AddMinutes(6);pkSession=Guid.NewGuid();
                db.RefreshTokens.Add(new RefreshToken{UserId=pkUser.Id,SessionId=pkSession,Token="guarded-passkey-retire",ExpiresAt=pkNow.UtcDateTime.AddDays(1)});
                await db.SaveChangesAsync();
            }
            var pkProtection=new Microsoft.AspNetCore.DataProtection.EphemeralDataProtectionProvider();
            var pkOperation=Guid.NewGuid();
            async Task<bool> RetirePk(string password,Guid operation)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.PasskeyLedger(db,hasher,pkRealm,pkOrigin)
                    .RevokeGuardedAsync(pkUser.Id,pkSession,password,pkHash,pkProtection,null,pkNow,pkGuard,operation);
            }
            Require(!await RetirePk("wrong",Guid.NewGuid()),"wrong retirement password accepted");
            Require((await authority.ReadAsync(pkRealm)) is {Generation:3,EnvelopeSha256:not null},"invalid retirement invalidated checkpoint");
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await RetirePk(pkPassword,pkOperation);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"passkey retirement completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<AccountPasskey>().AnyAsync(x=>x.UserId==pkUser.Id&&x.CredentialHash==pkHash&&x.RevokedUtc!=null),"passkey retirement tombstone missing");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==pkUser.Id)&&await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"passkey retirement session isolation");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==pkOperation&&x.Kind=="retire-passkey"&&x.SessionsRemoved==1),"retirement receipt missing");
                Require(!await writer.AdvanceAsync(pkRealm,4,Hash(newBytes)),"retirement allowed premature publication");
                Require(await pkGuard.ReconcileCommittedAsync(db,pkOperation),"passkey retirement reconciliation failed");
                Require(await writer.AdvanceAsync(pkRealm,4,Hash(newBytes)),"retirement reconciliation blocked publication");
            }

            // Guarded root provisioning, replacement and revocation: independent authority and synthetic possession.
            const string rootRealm="root-guard-fixture";
            await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('root-guard-fixture',0,NULL)");
            Require(await writer.AdvanceAsync(rootRealm,0,Hash(oldBytes)),"root checkpoint setup");
            var rootGuard=new AuthRecoveryMutationGuard(mutator,rootRealm);
            var rootUser=new User{Login="guarded-root-user",PasswordHash=hasher.Hash("synthetic-root-password")};
            var rootNow=DateTimeOffset.UtcNow;
            using var rootSigner=RSA.Create(2048);
            using var rootA=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            using var rootB=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            using var rootC=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            string RootPub(ECDsa k)=>Convert.ToBase64String(k.ExportSubjectPublicKeyInfo());
            string RootSign(ECDsa k,byte[] payload)=>Convert.ToBase64String(k.SignData(payload,HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
            string RootApprove(byte[] payload)=>Convert.ToBase64String(rootSigner.SignData(payload,HashAlgorithmName.SHA256,RSASignaturePadding.Pss));
            await using(var db=new AuthDbContext(options))
            {
                db.Users.Add(rootUser);
                db.RefreshTokens.Add(new RefreshToken{UserId=rootUser.Id,SessionId=Guid.NewGuid(),Token="root-guard-initial",ExpiresAt=rootNow.UtcDateTime.AddDays(1)});
                await db.SaveChangesAsync();
            }
            var rootGrant=new Models.Autorization.Services.DarkIdentityRootProvisioning.Grant(Guid.NewGuid(),rootUser.Id,rootRealm,
                RootPub(rootA),RootPub(rootB),rootNow.ToUnixTimeSeconds(),rootNow.ToUnixTimeSeconds()+300);
            var rootApproval=RootApprove(Models.Autorization.Services.DarkIdentityRootProvisioning.Payload(rootGrant));
            var proofA=RootSign(rootA,Models.Autorization.Services.DarkIdentityRootProvisioning.Possession(rootGrant,"mobile"));
            var proofB=RootSign(rootB,Models.Autorization.Services.DarkIdentityRootProvisioning.Possession(rootGrant,"darkcard"));
            async Task<bool> ProvisionRoot(string proof)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.DarkIdentityRootProvisioning(db,rootSigner)
                    .ProvisionGuardedAsync(rootGrant,rootApproval,proof,proofB,rootRealm,rootNow,rootGuard);
            }
            Require(!await ProvisionRoot("invalid"),"invalid root possession accepted");
            Require((await authority.ReadAsync(rootRealm)) is {Generation:1,EnvelopeSha256:not null},"invalid root proof invalidated checkpoint");
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await ProvisionRoot(proofA);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"root provisioning admission failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
                Require(!await db.Set<DarkIdentityRootKey>().AnyAsync(x=>x.UserId==rootUser.Id),"denied admission created roots");
            Require(await ProvisionRoot(proofA),"guarded root provisioning failed");
            Require(!await ProvisionRoot(proofA),"root provisioning replay accepted");
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<DarkIdentityRootKey>().CountAsync(x=>x.UserId==rootUser.Id)==2,"root pair missing");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==rootGrant.Id&&x.Kind=="provision-root"&&x.SessionsRemoved==1),"root provisioning receipt missing");
                Require(await writer.AdvanceAsync(rootRealm,2,Hash(newBytes)),"root provisioning blocked publication");
            }
            Models.Autorization.Security.DarkIdentityProof.CanonicalKey(RootPub(rootA),out var rootAFp);
            Models.Autorization.Security.DarkIdentityProof.CanonicalKey(RootPub(rootB),out var rootBFp);
            Models.Autorization.Security.DarkIdentityProof.CanonicalKey(RootPub(rootC),out var rootCFp);
            var rootChange=new Models.Autorization.Services.DarkIdentityRootLifecycle.Change(Guid.NewGuid(),rootUser.Id,rootRealm,"replace","mobile",
                rootGrant.Id,rootAFp,false,rootGrant.Id,rootBFp,RootPub(rootC),rootNow.ToUnixTimeSeconds(),rootNow.ToUnixTimeSeconds()+120);
            async Task<bool> ChangeRoot(Models.Autorization.Services.DarkIdentityRootLifecycle.Change change,ECDsa survivor,ECDsa? replacement)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.DarkIdentityRootLifecycle(db,rootSigner,rootRealm)
                    .ApplyGuardedAsync(change,RootApprove(Models.Autorization.Services.DarkIdentityRootLifecycle.Payload(change)),
                    RootSign(survivor,Models.Autorization.Services.DarkIdentityRootLifecycle.Proof(change,"surviving-root")),
                    replacement is null?null:RootSign(replacement,Models.Autorization.Services.DarkIdentityRootLifecycle.Proof(change,"replacement-root")),rootNow,rootGuard);
            }
            Require(!await ChangeRoot(rootChange,rootA,rootC),"wrong survivor authorized replacement");
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await ChangeRoot(rootChange,rootB,rootC);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"root replacement completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<DarkIdentityRootKey>().AnyAsync(x=>x.UserId==rootUser.Id&&x.Kind=="mobile"&&x.Fingerprint==rootCFp),"replacement root missing");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==rootChange.Id&&x.Kind=="replace-root"),"replacement receipt missing");
                Require(!await writer.AdvanceAsync(rootRealm,4,Hash(newBytes)),"replacement allowed premature publication");
                Require(await rootGuard.ReconcileCommittedAsync(db,rootChange.Id),"root replacement reconciliation failed");
                Require(await writer.AdvanceAsync(rootRealm,4,Hash(newBytes)),"root replacement blocked publication");
            }
            var rootRevoke=new Models.Autorization.Services.DarkIdentityRootLifecycle.Change(Guid.NewGuid(),rootUser.Id,rootRealm,"revoke","darkcard",
                rootGrant.Id,rootBFp,false,rootChange.Id,rootCFp,null,rootNow.ToUnixTimeSeconds(),rootNow.ToUnixTimeSeconds()+120);
            Require(await ChangeRoot(rootRevoke,rootC,null),"guarded root revocation failed");
            Require(!await ChangeRoot(rootRevoke,rootC,null),"root revocation replay accepted");
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<DarkIdentityRootKey>().AnyAsync(x=>x.UserId==rootUser.Id&&x.Kind=="darkcard"&&x.RevokedUtc!=null),"root revocation tombstone missing");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==rootRevoke.Id&&x.Kind=="revoke-root"),"root revocation receipt missing");
                Require(await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"root lifecycle revoked unrelated session");
                Require(await writer.AdvanceAsync(rootRealm,6,Hash(newBytes)),"root revocation blocked publication");
            }

            // Explicit workload revision changes: independent recovery authority, synthetic keys.
            const string workloadRealm="workload-guard-fixture";
            await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('workload-guard-fixture',0,NULL)");
            Require(await writer.AdvanceAsync(workloadRealm,0,Hash(oldBytes)),"workload checkpoint setup");
            var workloadGuard=new AuthRecoveryMutationGuard(mutator,workloadRealm);
            var workloadDir=Directory.CreateTempSubdirectory("guarded-workload-");
            try
            {
                using var workloadIssuer=RSA.Create(2048);
                using var workloadKey=RSA.Create(2048);
                using var workloadReplacement=RSA.Create(2048);
                var issuerPrivate=Path.Combine(workloadDir.FullName,"issuer.private.pem");
                var issuerPublic=Path.Combine(workloadDir.FullName,"issuer.public.pem");
                var workloadPublic=Path.Combine(workloadDir.FullName,"node.public.pem");
                var replacementPublic=Path.Combine(workloadDir.FullName,"replacement.public.pem");
                File.WriteAllText(issuerPrivate,workloadIssuer.ExportPkcs8PrivateKeyPem());
                File.WriteAllText(issuerPublic,workloadIssuer.ExportSubjectPublicKeyInfoPem());
                File.WriteAllText(workloadPublic,workloadKey.ExportSubjectPublicKeyInfoPem());
                File.WriteAllText(replacementPublic,workloadReplacement.ExportSubjectPublicKeyInfoPem());
                var workloadJwt=new Models.Autorization.Configuration.JwtOptions{Issuer="guarded-workload-fixture",
                    Audience="guarded-account-fixture",EnableKeyRing=true,PrivateKeyPath=issuerPrivate,PublicKeyPath=issuerPublic};
                var workloadId=Guid.NewGuid();
                const string workloadAudience="mysticego.service.diagnostics",workloadScope="diagnostics.write";
                await using(var db=new AuthDbContext(options))
                {
                    db.ManagedIdentities.Add(new ManagedIdentity{Id=workloadId,Name="guarded-workload",Kind="agent",SecretHash="not-used"});
                    await db.SaveChangesAsync();
                }
                Models.Autorization.Security.WorkloadTrust Revision(long rev,string path,bool revoked=false)=>new(workloadJwt,
                    [new Models.Autorization.Security.WorkloadGrant{IdentityId=workloadId,PublicKeyPath=path,
                        Audience=workloadAudience,Scopes=[workloadScope],KeyRevision=rev,KeyRevoked=revoked}]);
                async Task ApplyWorkload(Models.Autorization.Security.WorkloadTrust trust,Guid op)
                {
                    await using var db=new AuthDbContext(options);
                    await trust.ApplyKeyRevisionGuardedAsync(db,workloadId,workloadRealm,workloadGuard,op);
                }
                var initial=Revision(1,workloadPublic);
                var initialOp=Guid.NewGuid();
                await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM mystic_recovery_mutator");
                try
                {
                    var denied=false;
                    try{await ApplyWorkload(initial,initialOp);}
                    catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                    Require(denied,"workload admission failure not surfaced");
                }
                finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) TO mystic_recovery_mutator");}
                await using(var db=new AuthDbContext(options))
                    Require(!await db.Set<WorkloadKeyState>().AnyAsync(x=>x.IdentityId==workloadId),"denied admission registered key");
                await ApplyWorkload(initial,initialOp);
                await using(var db=new AuthDbContext(options))
                    Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==initialOp&&x.Kind=="workload-key-revision"),"workload receipt missing");
                Require(await writer.AdvanceAsync(workloadRealm,2,Hash(newBytes)),"registration blocked publication");
                var rotated=Revision(2,replacementPublic);
                var rotationOp=Guid.NewGuid();
                await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
                try
                {
                    var denied=false;
                    try{await ApplyWorkload(rotated,rotationOp);}
                    catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                    Require(denied,"workload completion failure not surfaced");
                }
                finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
                await using(var db=new AuthDbContext(options))
                {
                    Require(await db.Set<WorkloadKeyState>().AnyAsync(x=>x.IdentityId==workloadId&&x.Revision==2&&!x.Revoked),"rotation missing");
                    Require(!await writer.AdvanceAsync(workloadRealm,4,Hash(newBytes)),"rotation allowed premature publication");
                    Require(await workloadGuard.ReconcileCommittedAsync(db,rotationOp),"rotation reconciliation failed");
                }
                Require(await writer.AdvanceAsync(workloadRealm,4,Hash(newBytes)),"rotation blocked publication");
                var stale=false;
                try{await ApplyWorkload(initial,Guid.NewGuid());}
                catch(InvalidOperationException){stale=true;}
                Require(stale,"stale workload revision accepted");
                Require((await authority.ReadAsync(workloadRealm)) is {Generation:5,EnvelopeSha256:not null},"stale revision invalidated checkpoint");
                Models.Autorization.Security.WorkloadProof SignedWorkload()
                {
                    var proof=new Models.Autorization.Security.WorkloadProof(workloadId,Guid.NewGuid(),
                        DateTimeOffset.UtcNow.ToUnixTimeSeconds(),workloadAudience,workloadScope,"");
                    return proof with {Signature=Convert.ToBase64String(workloadReplacement.SignData(
                        Models.Autorization.Security.WorkloadTrust.SigningInput(workloadJwt.Issuer,proof),
                        HashAlgorithmName.SHA256,RSASignaturePadding.Pss))};
                }
                async Task<Models.Autorization.Security.WorkloadAccess?> Exchange(Models.Autorization.Security.WorkloadProof proof)
                {
                    await using var db=new AuthDbContext(options);
                    return await rotated.ExchangeAsync(db,proof,DateTimeOffset.UtcNow,default,guard:workloadGuard);
                }
                var deniedProof=SignedWorkload();
                await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM mystic_recovery_mutator");
                try
                {
                    var denied=false;
                    try{await Exchange(deniedProof);}
                    catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                    Require(denied,"workload exchange ignored authority denial");
                }
                finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) TO mystic_recovery_mutator");}
                await using(var db=new AuthDbContext(options))
                    Require(!await db.Set<WorkloadProofReceipt>().AnyAsync(x=>x.IdentityId==workloadId&&x.Nonce==deniedProof.Nonce),"denied proof consumed");
                var validProof=SignedWorkload();
                Require(await Exchange(validProof)!=null,"guarded workload exchange denied");
                Require(await Exchange(validProof)==null,"workload proof replay accepted");
                var unconfirmedProof=SignedWorkload();
                await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
                try
                {
                    var denied=false;
                    try{await Exchange(unconfirmedProof);}
                    catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                    Require(denied,"unconfirmed workload exchange returned credentials");
                }
                finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
                await using(var db=new AuthDbContext(options))
                {
                    Require(await db.Set<WorkloadProofReceipt>().AnyAsync(x=>x.IdentityId==workloadId&&x.Nonce==unconfirmedProof.Nonce),"unconfirmed proof not durably consumed");
                    var receipts=await db.Set<AuthRecoveryMutationReceipt>().AsNoTracking()
                        .Where(x=>x.Realm==workloadRealm&&x.Kind=="exchange-workload-proof").ToListAsync();
                    Require(receipts.Count==2,"workload exchange receipt count");
                    Require(!await writer.AdvanceAsync(workloadRealm,7,Hash(newBytes)),"unconfirmed exchange allowed publication");
                    var reconciled=0;
                    foreach(var receipt in receipts)
                        if(await workloadGuard.ReconcileCommittedAsync(db,receipt.OperationId))reconciled++;
                    Require(reconciled==1,"workload exchange reconciliation");
                }
                Require(await Exchange(unconfirmedProof)==null,"unconfirmed proof replay accepted");
                Require(await writer.AdvanceAsync(workloadRealm,7,Hash(newBytes)),"workload exchange blocked publication after reconciliation");
                var revokeOp=Guid.NewGuid();
                await ApplyWorkload(Revision(3,replacementPublic,true),revokeOp);
                Require(await Exchange(SignedWorkload())==null,"revoked workload issued credentials");
                Console.WriteLine("Guarded workload exchange passed: independent admission, replay denial, committed receipt, unconfirmed issuance and revocation.");
                await using(var db=new AuthDbContext(options))
                {
                    Require(await db.Set<WorkloadKeyState>().AnyAsync(x=>x.IdentityId==workloadId&&x.Revision==3&&x.Revoked),"revocation missing");
                    Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==revokeOp&&x.Kind=="workload-key-revision"),"revocation receipt missing");
                }
                Require(await writer.AdvanceAsync(workloadRealm,9,Hash(newBytes)),"revocation blocked publication");
            }
            finally{try{workloadDir.Delete(true);}catch{}}

            // Guarded managed identities: fresh administrator session, independent authority,
            // credential delivery only after confirmation and revocation without deleting history.
            const string managedRealm="managed-guard-fixture";
            await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('managed-guard-fixture',0,NULL)");
            Require(await writer.AdvanceAsync(managedRealm,0,Hash(oldBytes)),"managed identity checkpoint setup");
            var managedGuard=new AuthRecoveryMutationGuard(mutator,managedRealm);
            var managedNow=DateTimeOffset.UtcNow;
            async Task<Models.Autorization.Services.ManagedIdentityLifecycle.Provisioned> ProvisionManaged(Guid actor,Guid sid,Guid op)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.ManagedIdentityLifecycle(db,managedRealm)
                    .ProvisionGuardedAsync(actor,sid,"guarded-managed-fixture","agent",managedNow,managedGuard,op);
            }
            var invalidManaged=false;
            try{await ProvisionManaged(other.Id,Guid.NewGuid(),Guid.NewGuid());}
            catch(Models.Autorization.Internal.ForbiddenException){invalidManaged=true;}
            Require(invalidManaged,"unverified session provisioned identity");
            Require((await authority.ReadAsync(managedRealm)) is {Generation:1,EnvelopeSha256:not null},"invalid session invalidated checkpoint");
            var managedOperation=Guid.NewGuid();
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await ProvisionManaged(other.Id,callerSession,managedOperation);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"managed provisioning admission failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
                Require(!await db.ManagedIdentities.AnyAsync(x=>x.Name=="guarded-managed-fixture"),"denied admission created identity");
            var managed=await ProvisionManaged(other.Id,callerSession,managedOperation);
            await using(var db=new AuthDbContext(options))
            {
                var identity=await db.ManagedIdentities.AsNoTracking().SingleAsync(x=>x.Id==managed.IdentityId);
                Require(identity.Enabled&&identity.SecretHash!=managed.Secret&&BCrypt.Net.BCrypt.Verify(managed.Secret,identity.SecretHash),"managed credential storage invalid");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==managedOperation&&x.Kind=="provision-managed-identity"),"managed receipt missing");
            }
            Require(await writer.AdvanceAsync(managedRealm,2,Hash(newBytes)),"managed provisioning blocked publication");
            var managedRevoke=Guid.NewGuid();
            async Task<bool> RevokeManaged(Guid actor,Guid sid,Guid op)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.ManagedIdentityLifecycle(db,managedRealm)
                    .RevokeGuardedAsync(actor,sid,managed.IdentityId,managedNow,managedGuard,op);
            }
            invalidManaged=false;
            try{await RevokeManaged(user.Id,callerSession,Guid.NewGuid());}
            catch(Models.Autorization.Internal.ForbiddenException){invalidManaged=true;}
            Require(invalidManaged,"foreign account revoked managed identity");
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await RevokeManaged(other.Id,callerSession,managedRevoke);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"managed revocation completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.ManagedIdentities.AnyAsync(x=>x.Id==managed.IdentityId&&!x.Enabled),"managed revocation missing");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==managedRevoke&&x.Kind=="revoke-managed-identity"),"managed revocation receipt missing");
                Require(!await writer.AdvanceAsync(managedRealm,4,Hash(newBytes)),"managed revocation allowed premature publication");
                Require(await managedGuard.ReconcileCommittedAsync(db,managedRevoke),"managed revocation reconciliation failed");
            }
            Require(await writer.AdvanceAsync(managedRealm,4,Hash(newBytes)),"managed revocation blocked publication");
            Require(!await RevokeManaged(other.Id,callerSession,Guid.NewGuid()),"disabled identity revoked again");
            Require((await authority.ReadAsync(managedRealm)) is {Generation:5,EnvelopeSha256:not null},"no-op revocation invalidated checkpoint");

            // Revocation-only device grant pilot: exact generation and scope withdrawal.
            const string deviceRealm="device-grant-guard-fixture";
            await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('device-grant-guard-fixture',0,NULL)");
            Require(await writer.AdvanceAsync(deviceRealm,0,Hash(oldBytes)),"device checkpoint setup");
            var deviceGuard=new AuthRecoveryMutationGuard(mutator,deviceRealm);
            var deviceOwner=new User{Login="guarded-device-owner",PasswordHash=hasher.Hash("fixture-device-password")};
            var deviceSession=Guid.NewGuid();
            var deviceOne=Guid.NewGuid();var deviceTwo=Guid.NewGuid();
            var deviceGeneration=Guid.NewGuid();var deviceNow=DateTimeOffset.UtcNow;
            await using(var db=new AuthDbContext(options))
            {
                db.Users.Add(deviceOwner);
                db.RefreshTokens.Add(new RefreshToken{UserId=deviceOwner.Id,SessionId=deviceSession,Token="guarded-device-session",ExpiresAt=deviceNow.UtcDateTime.AddDays(1)});
                db.AccountFeatureConsents.Add(new AccountFeatureConsent{UserId=deviceOwner.Id,Scope="desktop-control",PolicyVersion="1",Enabled=true,UpdatedUtc=deviceNow.UtcDateTime});
                db.AccountDeviceGrants.AddRange(
                    new AccountDeviceGrant{UserId=deviceOwner.Id,DeviceId=deviceOne,GrantId=deviceGeneration,Scope="desktop-control",PolicyVersion="1",GrantedUtc=deviceNow.UtcDateTime},
                    new AccountDeviceGrant{UserId=deviceOwner.Id,DeviceId=deviceTwo,GrantId=Guid.NewGuid(),Scope="desktop-control",PolicyVersion="1",GrantedUtc=deviceNow.UtcDateTime},
                    new AccountDeviceGrant{UserId=deviceOwner.Id,DeviceId=deviceOne,GrantId=Guid.NewGuid(),Scope="recording",PolicyVersion="1",GrantedUtc=deviceNow.UtcDateTime},
                    new AccountDeviceGrant{UserId=other.Id,DeviceId=deviceOne,GrantId=Guid.NewGuid(),Scope="desktop-control",PolicyVersion="1",GrantedUtc=deviceNow.UtcDateTime});
                await db.SaveChangesAsync();
            }
            async Task<bool> RevokeDevice(Guid sid,Guid generation,Guid op)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.DeviceGrantRevocation(db,deviceRealm)
                    .RevokeDeviceGuardedAsync(deviceOwner.Id,sid,deviceOne,generation,"desktop-control",deviceNow,deviceGuard,op);
            }
            Require(!await RevokeDevice(callerSession,deviceGeneration,Guid.NewGuid()),"foreign session revoked device grant");
            Require(!await RevokeDevice(deviceSession,Guid.NewGuid(),Guid.NewGuid()),"stale generation revoked device grant");
            Require((await authority.ReadAsync(deviceRealm)) is {Generation:1,EnvelopeSha256:not null},"invalid device request invalidated checkpoint");
            var deviceOp=Guid.NewGuid();
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await RevokeDevice(deviceSession,deviceGeneration,deviceOp);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"device admission failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
                Require(await db.AccountDeviceGrants.AnyAsync(x=>x.GrantId==deviceGeneration&&x.RevokedUtc==null),"denied admission revoked grant");
            Require(await RevokeDevice(deviceSession,deviceGeneration,deviceOp),"device revocation failed");
            Require(await writer.AdvanceAsync(deviceRealm,2,Hash(newBytes)),"device revocation blocked publication");
            var scopeOp=Guid.NewGuid();
            async Task<bool> WithdrawDeviceScope(Guid op)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.DeviceGrantRevocation(db,deviceRealm)
                    .WithdrawScopeGuardedAsync(deviceOwner.Id,deviceSession,"desktop-control",deviceNow,deviceGuard,op);
            }
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await WithdrawDeviceScope(scopeOp);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"scope withdrawal completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(!await db.AccountFeatureConsents.AnyAsync(x=>x.UserId==deviceOwner.Id&&x.Scope=="desktop-control"&&x.Enabled),"scope consent remained enabled");
                Require(!await db.AccountDeviceGrants.AnyAsync(x=>x.UserId==deviceOwner.Id&&x.Scope=="desktop-control"&&x.RevokedUtc==null),"scope grant remained active");
                Require(await db.AccountDeviceGrants.AnyAsync(x=>x.UserId==deviceOwner.Id&&x.Scope=="recording"&&x.RevokedUtc==null)&&
                    await db.AccountDeviceGrants.AnyAsync(x=>x.UserId==other.Id&&x.DeviceId==deviceOne&&x.RevokedUtc==null),"scope withdrawal crossed account or scope");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==deviceOp&&x.Kind=="revoke-device-grant")&&
                    await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==scopeOp&&x.Kind=="withdraw-device-scope"),"device receipt missing");
                Require(!await writer.AdvanceAsync(deviceRealm,4,Hash(newBytes)),"scope withdrawal allowed premature publication");
                Require(await deviceGuard.ReconcileCommittedAsync(db,scopeOp),"scope reconciliation failed");
            }
            Require(await writer.AdvanceAsync(deviceRealm,4,Hash(newBytes)),"scope withdrawal blocked publication");
            Require(!await WithdrawDeviceScope(Guid.NewGuid()),"withdrawn scope mutated again");
            Require((await authority.ReadAsync(deviceRealm)) is {Generation:5,EnvelopeSha256:not null},"no-op scope withdrawal invalidated checkpoint");

            // Guarded approvals cannot re-use an overwritten or revoked generation.
            await using(var db=new AuthDbContext(options))
            {
                db.AuditRegistrationAcceptances.Add(new AuditRegistrationAcceptance{UserId=deviceOwner.Id,TermsVersion="1",PrivacyVersion="1",AcceptedUtc=deviceNow.UtcDateTime});
                db.AccountLicenseAcceptances.Add(new AccountLicenseAcceptance{UserId=deviceOwner.Id,Version="1",AcceptedUtc=deviceNow.UtcDateTime});
                await db.SaveChangesAsync();
            }
            var approvalPolicy=new Models.Autorization.Services.DeviceGrantApproval.Policy("1","1","1","1");
            async Task<bool> ApproveDevice(Guid generation,Guid op)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.DeviceGrantApproval(db,deviceRealm)
                    .ApproveGuardedAsync(deviceOwner.Id,deviceSession,deviceOne,generation,"desktop-control",approvalPolicy,deviceNow,deviceGuard,op);
            }
            Require(!await ApproveDevice(Guid.NewGuid(),Guid.NewGuid()),"withdrawn scope approved");
            await using(var db=new AuthDbContext(options))
                await db.AccountFeatureConsents.Where(x=>x.UserId==deviceOwner.Id&&x.Scope=="desktop-control")
                    .ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,true));
            var newGeneration=Guid.NewGuid();var approveOp=Guid.NewGuid();
            Require(!await ApproveDevice(deviceGeneration,Guid.NewGuid()),"revoked generation reused");
            Require(await ApproveDevice(newGeneration,approveOp),"guarded approval denied");
            Require(await writer.AdvanceAsync(deviceRealm,6,Hash(newBytes)),"approval blocked publication");
            Require(!await ApproveDevice(deviceGeneration,Guid.NewGuid()),"overwritten generation reused");
            Require(!await ApproveDevice(newGeneration,Guid.NewGuid()),"current generation replayed");
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<AccountDeviceGrantHistory>().CountAsync(x=>x.GrantId==deviceGeneration||x.GrantId==newGeneration)==2,"grant history missing");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==approveOp&&x.Kind=="approve-device-grant"),"approval receipt missing");
                Require(await db.AccountDeviceGrants.AnyAsync(x=>x.UserId==deviceOwner.Id&&x.DeviceId==deviceOne&&x.Scope=="desktop-control"&&x.GrantId==newGeneration&&x.RevokedUtc==null),"new grant missing");
            }

            // Actual TOTP enrollment and retirement ledgers with independent authority.
            const string mfaRealm="mfa-guard-fixture";
            const string mfaPassword="synthetic-totp-password";
            await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('mfa-guard-fixture',0,NULL)");
            Require(await writer.AdvanceAsync(mfaRealm,0,Hash(oldBytes)),"MFA checkpoint setup");
            var mfaGuard=new AuthRecoveryMutationGuard(mutator,mfaRealm);
            var protection=new Microsoft.AspNetCore.DataProtection.EphemeralDataProtectionProvider();
            var mfaUser=new User{Login="guarded-totp-user",PasswordHash=hasher.Hash(mfaPassword)};
            var mfaSession=Guid.NewGuid();var mfaOtherSession=Guid.NewGuid();
            var now=DateTimeOffset.UtcNow;
            await using(var db=new AuthDbContext(options))
            {
                db.Users.Add(mfaUser);
                db.RefreshTokens.AddRange(new RefreshToken{UserId=mfaUser.Id,SessionId=mfaSession,
                    Token="mfa-guard-one",ExpiresAt=now.UtcDateTime.AddDays(1)},
                    new RefreshToken{UserId=mfaUser.Id,SessionId=mfaOtherSession,
                    Token="mfa-guard-two",ExpiresAt=now.UtcDateTime.AddDays(1)});
                await db.SaveChangesAsync();
            }
            Models.Autorization.Security.TotpEnrollmentLedger.Setup setup;
            await using(var db=new AuthDbContext(options))
                setup=await new Models.Autorization.Security.TotpEnrollmentLedger(db,protection,hasher,mfaRealm)
                    .BeginAsync(mfaUser.Id,mfaSession,mfaPassword,now,default)??throw new Exception("MFA setup denied");
            byte[] DecodeSeed(string text)
            {
                const string alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
                var bytes=new List<byte>();int buffer=0,bits=0;
                foreach(var c in text)
                {
                    int digit=alphabet.IndexOf(c);
                    if(digit<0)throw new Exception("Invalid fixture seed");
                    buffer=(buffer<<5)|digit;bits+=5;
                    if(bits>=8){bits-=8;bytes.Add((byte)(buffer>>bits));}
                    buffer&=(1<<bits)-1;
                }
                return bytes.ToArray();
            }
            string CodeAt(DateTimeOffset time)
            {
                var seed=DecodeSeed(setup.SecretBase32);
                try{return Models.Autorization.Security.Totp.Compute(seed,time.ToUnixTimeSeconds()/30)
                    .ToString("D6",System.Globalization.CultureInfo.InvariantCulture);}
                finally{CryptographicOperations.ZeroMemory(seed);}
            }
            async Task<bool> Confirm(Guid sid,string password,string code,AuthRecoveryMutationGuard g,Guid op)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Security.TotpEnrollmentLedger(db,protection,hasher,mfaRealm)
                    .ConfirmGuardedAsync(mfaUser.Id,sid,setup.FactorId,password,code,now,g,op);
            }
            Require(!await Confirm(mfaOtherSession,mfaPassword,CodeAt(now),mfaGuard,Guid.NewGuid()),"foreign enrollment session accepted");
            Require(!await Confirm(mfaSession,"wrong",CodeAt(now),mfaGuard,Guid.NewGuid()),"wrong enrollment password accepted");
            Require((await authority.ReadAsync(mfaRealm)) is {Generation:1,EnvelopeSha256:not null},"invalid MFA confirmation invalidated checkpoint");
            var deniedMfa=false;
            try{await Confirm(mfaSession,mfaPassword,CodeAt(now),new AuthRecoveryMutationGuard(mutator,"missing"),Guid.NewGuid());}
            catch(InvalidOperationException e) when(e.Message=="Recovery mutation admission denied."){deniedMfa=true;}
            Require(deniedMfa,"missing authority allowed MFA");
            await using(var db=new AuthDbContext(options))
                Require(!await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==mfaUser.Id),"denied admission activated factor");
            var activation=Guid.NewGuid();
            Require(await Confirm(mfaSession,mfaPassword,CodeAt(now),mfaGuard,activation),"guarded activation denied");
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==mfaUser.Id&&x.FactorId==setup.FactorId&&x.Enabled),"guarded activation lost");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==mfaUser.Id)&&await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"activation session isolation");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==activation&&x.Kind=="activate-totp"&&x.SessionsRemoved==2),"activation receipt missing");
                Require(await writer.AdvanceAsync(mfaRealm,2,Hash(newBytes)),"activation blocked publication");
                now=now.AddMinutes(6);
                db.RefreshTokens.AddRange(new RefreshToken{UserId=mfaUser.Id,SessionId=mfaSession,Token="mfa-retire-assured",
                    MfaFactorId=setup.FactorId,ExpiresAt=now.UtcDateTime.AddDays(1)},
                    new RefreshToken{UserId=mfaUser.Id,SessionId=mfaOtherSession,Token="mfa-retire-unassured",ExpiresAt=now.UtcDateTime.AddDays(1)});
                await db.SaveChangesAsync();
            }
            async Task<bool> Retire(Guid sid,string password,string code,Guid op)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Security.TotpLifecycleLedger(db,protection,hasher,mfaRealm)
                    .RetireGuardedAsync(mfaUser.Id,sid,setup.FactorId,password,code,now,mfaGuard,op);
            }
            Require(!await Retire(mfaOtherSession,mfaPassword,CodeAt(now),Guid.NewGuid()),"unassured retirement accepted");
            Require(!await Retire(mfaSession,"wrong",CodeAt(now),Guid.NewGuid()),"wrong retirement password accepted");
            Require((await authority.ReadAsync(mfaRealm)) is {Generation:3,EnvelopeSha256:not null},"invalid retirement invalidated checkpoint");
            var retirement=Guid.NewGuid();
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                deniedMfa=false;
                try{await Retire(mfaSession,mfaPassword,CodeAt(now),retirement);}
                catch(PostgresException e) when(e.SqlState=="42501"){deniedMfa=true;}
                Require(deniedMfa,"retirement completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==mfaUser.Id&&!x.Enabled&&x.ProtectedSeed==""),"retirement tombstone lost");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==mfaUser.Id)&&await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"retirement session isolation");
                Require(!await Models.Autorization.Security.MfaSessionPolicy.AllowsAsync(db,mfaUser.Id,null,default),"retired factor allowed password downgrade");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==retirement&&x.Kind=="retire-totp"&&x.SessionsRemoved==2),"retirement receipt missing");
                Require(!await writer.AdvanceAsync(mfaRealm,4,Hash(newBytes)),"retirement allowed premature publication");
                Require(await new AuthRecoveryMutationGuard(mutator,mfaRealm).ReconcileCommittedAsync(db,retirement),"retirement reconciliation failed");
                Require(await writer.AdvanceAsync(mfaRealm,4,Hash(newBytes)),"retirement reconciliation blocked publication");
            }

            // Recover the retired factor through the actual signed DarkIdentity ceremony.
            // Synthetic software keys only: this fixture is not hardware provenance acceptance.
            now=now.AddMinutes(6);
            using var rootProvisioner=RSA.Create(2048);
            using var rootMobile=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            using var rootCard=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            using var foreignRoot=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var grant=new Models.Autorization.Services.DarkIdentityRootProvisioning.Grant(Guid.NewGuid(),mfaUser.Id,mfaRealm,
                Convert.ToBase64String(rootMobile.ExportSubjectPublicKeyInfo()),Convert.ToBase64String(rootCard.ExportSubjectPublicKeyInfo()),
                now.ToUnixTimeSeconds(),now.ToUnixTimeSeconds()+300);
            string Proof(ECDsa key,byte[] payload)=>Convert.ToBase64String(key.SignData(payload,HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
            await using(var db=new AuthDbContext(options))
            {
                var approval=Convert.ToBase64String(rootProvisioner.SignData(
                    Models.Autorization.Services.DarkIdentityRootProvisioning.Payload(grant),HashAlgorithmName.SHA256,RSASignaturePadding.Pss));
                Require(await new Models.Autorization.Services.DarkIdentityRootProvisioning(db,rootProvisioner).ProvisionAsync(
                    grant,approval,Proof(rootMobile,Models.Autorization.Services.DarkIdentityRootProvisioning.Possession(grant,"mobile")),
                    Proof(rootCard,Models.Autorization.Services.DarkIdentityRootProvisioning.Possession(grant,"darkcard")),mfaRealm,now,default),"root fixture provisioning failed");
            }
            Models.Autorization.Services.DarkIdentityMfaRecoveryLedger.Setup recovery;
            await using(var db=new AuthDbContext(options))
                recovery=await new Models.Autorization.Services.DarkIdentityMfaRecoveryLedger(db,protection,mfaRealm)
                    .BeginAsync(mfaUser.Id,setup.FactorId,"mobile",now,default)??throw new Exception("Recovery fixture setup denied");
            var payload=Convert.FromBase64String(recovery.PayloadBase64);
            var recoverySignature=Proof(rootMobile,payload);
            string RecoveryCode(DateTimeOffset t)
            {
                var seed=Convert.FromBase64String(recovery.SecretBase64);
                try{return Models.Autorization.Security.Totp.Compute(seed,t.ToUnixTimeSeconds()/30)
                    .ToString("D6",System.Globalization.CultureInfo.InvariantCulture);}
                finally{CryptographicOperations.ZeroMemory(seed);}
            }
            async Task<bool> Recover(string sig,string code,Guid newFactor,AuthRecoveryMutationGuard g)
            {
                await using var db=new AuthDbContext(options);
                return await new Models.Autorization.Services.DarkIdentityMfaRecoveryLedger(db,protection,mfaRealm)
                    .CompleteGuardedAsync(mfaUser.Id,setup.FactorId,recovery.ChallengeId,newFactor,"mobile",sig,code,now,g);
            }
            Require(!await Recover(Proof(foreignRoot,payload),RecoveryCode(now),recovery.NewFactorId,mfaGuard),"foreign root recovered MFA");
            Require(!await Recover(recoverySignature,"invalid",recovery.NewFactorId,mfaGuard),"invalid replacement code accepted");
            Require(!await Recover(recoverySignature,RecoveryCode(now),Guid.NewGuid(),mfaGuard),"substituted replacement factor accepted");
            var wrongRealm=false;
            try{await Recover(recoverySignature,RecoveryCode(now),recovery.NewFactorId,new AuthRecoveryMutationGuard(mutator,"foreign"));}
            catch(InvalidOperationException e) when(e.Message=="Recovery authority realm mismatch."){wrongRealm=true;}
            Require(wrongRealm,"foreign recovery authority realm accepted");
            Require((await authority.ReadAsync(mfaRealm)) is {Generation:5,EnvelopeSha256:not null},"invalid root proof invalidated checkpoint");
            // Deny the actual independent begin function; proof consumption and factor change must roll back.
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await Recover(recoverySignature,RecoveryCode(now),recovery.NewFactorId,mfaGuard);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"recovery authority failure was not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==mfaUser.Id&&x.FactorId==setup.FactorId&&!x.Enabled),"denied admission replaced factor");
                Require(await db.Set<DarkIdentityRootChallenge>().AnyAsync(x=>x.Id==recovery.ChallengeId&&!x.Consumed),"denied admission consumed root proof");
                Require(!await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==recovery.ChallengeId),"denied admission wrote receipt");
                db.RefreshTokens.Add(new RefreshToken{UserId=mfaUser.Id,SessionId=Guid.NewGuid(),Token="root-recovery-fixture-session",ExpiresAt=now.UtcDateTime.AddDays(1)});
                await db.SaveChangesAsync();
            }
            await Exec(store,"REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                var denied=false;
                try{await Recover(recoverySignature,RecoveryCode(now),recovery.NewFactorId,mfaGuard);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"recovery completion failure not surfaced");
            }
            finally{await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var db=new AuthDbContext(options))
            {
                Require(await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==mfaUser.Id&&x.Enabled&&x.FactorId==recovery.NewFactorId&&x.ProtectedSeed!=""),"new factor not committed");
                Require(!await db.Set<DarkIdentityMfaRecovery>().AnyAsync(x=>x.UserId==mfaUser.Id)&&
                    await db.Set<DarkIdentityRootChallenge>().AnyAsync(x=>x.Id==recovery.ChallengeId&&x.Consumed),"recovery proof cleanup");
                Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==mfaUser.Id)&&await db.RefreshTokens.AnyAsync(x=>x.SessionId==callerSession),"recovery session isolation");
                Require(!await new Models.Autorization.Security.TotpFactorLedger(db,protection,mfaRealm)
                    .VerifyAndConsumeAsync(mfaUser.Id,RecoveryCode(now),now,default),"recovery setup code replay accepted");
                Require(!await Models.Autorization.Security.MfaSessionPolicy.AllowsAsync(db,mfaUser.Id,setup.FactorId,default),"old factor assurance accepted");
                Require(await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==recovery.ChallengeId&&x.Kind=="recover-totp"&&x.SessionsRemoved==1),"recovery receipt missing");
                Require(!await writer.AdvanceAsync(mfaRealm,6,Hash(newBytes)),"recovery allowed premature publication");
                Require(await new AuthRecoveryMutationGuard(mutator,mfaRealm).ReconcileCommittedAsync(db,recovery.ChallengeId),"recovery reconciliation failed");
                Require(await writer.AdvanceAsync(mfaRealm,6,Hash(newBytes)),"recovery reconciliation blocked publication");
            }
            Require(!await Recover(recoverySignature,RecoveryCode(now),recovery.NewFactorId,mfaGuard),"recovery challenge replay accepted");

            // Simulate process loss after begin, before local commit. No automatic clear.
            var pending=Guid.NewGuid();
            Require(await guard.BeginAsync(pending),"pending operation not recorded");
            Require(!await guard.BeginAsync(pending),"pending operation replay accepted");
            var afterCrash=new AuthRecoveryAuthority(attester);
            Require((await afterCrash.ReadAsync("fixture")) is {Generation:9,EnvelopeSha256:null},"pending state lost");
            await using(var fresh=new AuthDbContext(options))
                Require(!await restartedGuard.ReconcileCommittedAsync(fresh,pending),"uncommitted operation cleared");
            Require(!await writer.AdvanceAsync("fixture",9,Hash(oldBytes)),"published during unresolved mutation");
            Require(await afterCrash.AttestAsync("fixture",AuthRecoveryAuthority.NewChallenge(),signer)==null,"unresolved mutation attested");
        }
        finally{Directory.Delete(dir,true);}
        // Runtime window covers all boot/worker/request writers conservatively,
        // even if an individual operation has no recovery receipt.
        const string windowRealm="runtime-window-fixture";
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('runtime-window-fixture',0,NULL)");
        // A separate real LOGIN inherits the NOLOGIN owner role; never use the
        // superuser connection to perform the ordinary offline close operation.
        await Exec(store,"CREATE ROLE fixture_offline_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"+secret+"'; GRANT mystic_recovery_owner TO fixture_offline_owner; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_offline_owner");
        await using var offlineOwner=Login(supplied.Database,"fixture_offline_owner");
        await using(var roleCheck=offlineOwner.CreateCommand("SELECT NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication FROM pg_roles WHERE rolname=current_user"))
            Require(await roleCheck.ExecuteScalarAsync() is true,"offline owner is not a restricted login");
        async Task<bool> CloseWindow(string realm,Guid window)
        {
            await using var cmd=offlineOwner.CreateCommand("SELECT recovery_authority.close_runtime_window(@realm,@window)");
            cmd.Parameters.AddWithValue("realm",realm);cmd.Parameters.AddWithValue("window",window);
            return await cmd.ExecuteScalarAsync() is true;
        }
        var windowWriter=new AuthRecoveryAuthority(publisher);
        var windowReader=new AuthRecoveryAuthority(attester);
        var windowGuard=new AuthRecoveryMutationGuard(mutator,windowRealm);
        var windowA=Guid.NewGuid();var windowB=Guid.NewGuid();
        var digest=Convert.ToHexString(SHA256.HashData(new byte[]{1,2,3}));
        Require(await windowWriter.AdvanceAsync(windowRealm,0,digest),"runtime initial publish");
        Require(await windowGuard.OpenRuntimeWindowAsync(windowA),"runtime startup admission");
        Require(!await windowGuard.OpenRuntimeWindowAsync(windowA),"runtime window replay");
        Require((await windowReader.ReadAsync(windowRealm)) is {Generation:2,EnvelopeSha256:null},"startup did not invalidate backup");
        Require(await windowGuard.OpenRuntimeWindowAsync(windowB),"second runtime window");
        Require(!await windowWriter.AdvanceAsync(windowRealm,3,digest),"publish while runtimes active");
        await Denied(mutator,$"SELECT recovery_authority.close_runtime_window('{windowRealm}','{windowA:D}')");
        await Denied(publisher,$"SELECT recovery_authority.close_runtime_window('{windowRealm}','{windowA:D}')");
        await Denied(attester,$"SELECT recovery_authority.open_runtime_window('{windowRealm}','{Guid.NewGuid():D}')");
        await using(var bypass=mutator.CreateCommand("SELECT recovery_authority.complete_mutation(@realm,@operation)"))
        {
            bypass.Parameters.AddWithValue("realm",windowRealm);bypass.Parameters.AddWithValue("operation",windowA);
            Require(await bypass.ExecuteScalarAsync() is false,"ordinary mutation completion closed runtime window");
        }
        await Denied(attester,$"SELECT recovery_authority.close_runtime_window('{windowRealm}','{windowA:D}')");
        await Denied(consumerStore,$"SELECT recovery_authority.close_runtime_window('{windowRealm}','{windowA:D}')");
        Require(!await CloseWindow("foreign",windowA),"foreign realm window closed");
        Require(!await CloseWindow(windowRealm,Guid.NewGuid()),"unknown window closed");
        Require(await CloseWindow(windowRealm,windowA),"offline owner close failed");
        Require(!await CloseWindow(windowRealm,windowA),"repeated window close accepted");
        Require(!await windowWriter.AdvanceAsync(windowRealm,3,digest),"other runtime remained active");
        // New connection/process does not automatically clear an unresolved window.
        Require((await new AuthRecoveryAuthority(attester).ReadAsync(windowRealm))?.EnvelopeSha256 is null,"restart revived backup");
        // An ordinary unresolved mutation is not a window and must still block
        // publication, even when the offline owner has closed every known window.
        var unresolved=Guid.NewGuid();
        Require(await windowGuard.BeginAsync(unresolved),"unresolved mutation setup");
        Require(!await CloseWindow(windowRealm,unresolved),"ordinary mutation cleared by owner close");
        Require(await CloseWindow(windowRealm,windowB),"second owner close failed");
        Require(!await windowWriter.AdvanceAsync(windowRealm,4,digest),"publication cleared unresolved ordinary mutation");
        // This synthetic mutation has no committed write. Leave it unresolved,
        // rather than fabricating a production receipt. Use a fresh realm below.
        Console.WriteLine("Recovery offline owner smoke passed: restricted LOGIN, exact window IDs, cross-realm/unknown/repeat rejection, ordinary unresolved mutation still blocks publication.");
        // Provision and exercise the independent review capability before the
        // actual encrypted restore so that the latter can use the same authority.
        await AuthActivationReviewSmoke.Run(store,cs,secret,writer,authority,consumer);
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('fenced-envelope-fixture',0,NULL)");
        await AuthBackupEnvelopeSmoke.Run(new AuthBackupEnvelopeSmoke.Independent(writer,authority,consumer,
            new AuthRecoveryMutationGuard(mutator,"fenced-envelope-fixture"),
            async window=>{Require(await CloseWindow("fenced-envelope-fixture",window),"fenced fixture owner close failed");},
            candidate=>AuthActivationReviewSmoke.ReviewActualAsync(store,cs,secret,candidate)));
        // Apply after the handoff/target migrations; use independent LOGINs over VerifyFull.
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.ExclusiveRuntime.Sql")
            ??throw new Exception("Exclusive runtime SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        const string exclusiveRealm="exclusive-runtime-fixture";
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('exclusive-runtime-fixture',0,NULL),('exclusive-runtime-other',0,NULL)");
        async Task<bool> EnableExclusive(string realm)
        {
            await using var cmd=offlineOwner.CreateCommand("SELECT recovery_authority.enable_exclusive_runtime(@realm)");
            cmd.Parameters.AddWithValue("realm",realm);
            return await cmd.ExecuteScalarAsync() is true;
        }
        await Denied(mutator,"SELECT recovery_authority.enable_exclusive_runtime('exclusive-runtime-fixture')");
        await Denied(publisher,"SELECT recovery_authority.enable_exclusive_runtime('exclusive-runtime-fixture')");
        Require(!await EnableExclusive("missing-exclusive-realm"),"unknown exclusive realm enrolled");
        Require(!await EnableExclusive(windowRealm),"unresolved mutation permitted enrollment");
        var exclusiveGuard=new AuthRecoveryMutationGuard(mutator,exclusiveRealm);
        var preexisting=Guid.NewGuid();
        Require(await exclusiveGuard.OpenRuntimeWindowAsync(preexisting),"preexisting runtime setup");
        Require(!await EnableExclusive(exclusiveRealm),"active writer permitted exclusive enrollment");
        Require(await CloseWindow(exclusiveRealm,preexisting),"preexisting runtime close");
        Require(await EnableExclusive(exclusiveRealm),"owner enrollment failed");
        Require(!await EnableExclusive(exclusiveRealm),"exclusive enrollment repeated");
        Require(await EnableExclusive("exclusive-runtime-other"),"independent realm enrollment");
        Require(await windowWriter.AdvanceAsync(exclusiveRealm,1,digest),"exclusive checkpoint setup");
        var contenders=new[]{Guid.NewGuid(),Guid.NewGuid()};
        await using(var firstHost=Login(supplied.Database,"fixture_mutator"))
        await using(var secondHost=Login(supplied.Database,"fixture_mutator"))
        {
            var exclusiveAdmissionResults=await Task.WhenAll(
                new AuthRecoveryMutationGuard(firstHost,exclusiveRealm).OpenRuntimeWindowAsync(contenders[0]),
                new AuthRecoveryMutationGuard(secondHost,exclusiveRealm).OpenRuntimeWindowAsync(contenders[1]));
            Require(exclusiveAdmissionResults.Count(x=>x)==1,"exclusive admission not atomic");
            var active=contenders[exclusiveAdmissionResults[0]?0:1];
            Require((await windowReader.ReadAsync(exclusiveRealm)) is {Generation:3,EnvelopeSha256:null},"denied contender changed generation");
            await Denied(secondHost,$"SELECT recovery_authority.close_runtime_window('{exclusiveRealm}','{active:D}')");
            await using(var bypass=secondHost.CreateCommand("SELECT recovery_authority.complete_mutation(@realm,@operation)"))
            {
                bypass.Parameters.AddWithValue("realm",exclusiveRealm);
                bypass.Parameters.AddWithValue("operation",active);
                Require(await bypass.ExecuteScalarAsync() is false,"runtime completed exclusive window");
            }
            // Disposing both data sources simulates lost connections. The durable
            // marker survives and must not be released by a connection lease.
            await firstHost.DisposeAsync();
            await secondHost.DisposeAsync();
            await using var restartedHost=Login(supplied.Database,"fixture_mutator");
            var restartedExclusive=new AuthRecoveryMutationGuard(restartedHost,exclusiveRealm);
            Require(!await restartedExclusive.OpenRuntimeWindowAsync(Guid.NewGuid()),"exclusive admission survived neither crash nor disconnect");
            Require(!await windowWriter.AdvanceAsync(exclusiveRealm,3,digest),"published while exclusive runtime admitted");
            var otherWindow=Guid.NewGuid();
            Require(await new AuthRecoveryMutationGuard(restartedHost,"exclusive-runtime-other").OpenRuntimeWindowAsync(otherWindow),"cross-realm exclusion");
            Require(!await CloseWindow("exclusive-runtime-other",active),"foreign realm close accepted");
            Require(await CloseWindow("exclusive-runtime-other",otherWindow),"other realm close failed");
            Require(await CloseWindow(exclusiveRealm,active),"exact offline owner close failed");
            Require(!await CloseWindow(exclusiveRealm,active),"exclusive close replay");
            var pendingExclusive=Guid.NewGuid();
            Require(await restartedExclusive.BeginAsync(pendingExclusive),"unresolved mutation setup");
            Require(!await restartedExclusive.OpenRuntimeWindowAsync(Guid.NewGuid()),"unresolved mutation allowed new admission");
            // This is a disposable synthetic marker; deliberately leave unresolved.
        }
        Console.WriteLine("Exclusive runtime admission smoke passed: owner-only opt-in, concurrent independent LOGIN connections, restart persistence, generation integrity, exact owner closure, realm isolation, unresolved mutation denial. No activation.");
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.RuntimeLogin.Sql")
            ??throw new Exception("Runtime login SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        const string boundRealm="runtime-login-fixture";
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('runtime-login-fixture',0,NULL)");
        await Exec(store,"CREATE ROLE fixture_runtime_replacement LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT mystic_recovery_mutator TO fixture_runtime_replacement; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_runtime_replacement");
        async Task<bool> BindRuntime(string? expected,string next)
        {
            await using var cmd=offlineOwner.CreateCommand("SELECT recovery_authority.bind_runtime_login(@realm,@expected,@next)");
            cmd.Parameters.AddWithValue("realm",boundRealm);
            cmd.Parameters.AddWithValue("expected",NpgsqlTypes.NpgsqlDbType.Text,(object?)expected??DBNull.Value);
            cmd.Parameters.AddWithValue("next",next);
            return await cmd.ExecuteScalarAsync() is true;
        }
        await Denied(mutator,"SELECT recovery_authority.bind_runtime_login('runtime-login-fixture',NULL,'fixture_mutator')");
        Require(!await BindRuntime(null,"fixture_mutator"),"nonexclusive realm bound");
        Require(await EnableExclusive(boundRealm),"bound realm enrollment");
        Require(!await BindRuntime(null,"fixture_attester"),"nonmutation login bound");
        Require(await BindRuntime(null,"fixture_mutator"),"initial runtime login binding");
        Require(!await BindRuntime(null,"fixture_runtime_replacement"),"binding changed without expected login");
        var oldRuntime=new AuthRecoveryMutationGuard(mutator,boundRealm);
        await using(var replacement=Login(supplied.Database,"fixture_runtime_replacement"))
        {
            var nextRuntime=new AuthRecoveryMutationGuard(replacement,boundRealm);
            Require(!await nextRuntime.OpenRuntimeWindowAsync(Guid.NewGuid()),"unbound replacement started");
            var oldWindow=Guid.NewGuid();
            Require(await oldRuntime.OpenRuntimeWindowAsync(oldWindow),"bound runtime denied");
            Require(!await BindRuntime("fixture_mutator","fixture_runtime_replacement"),"rotation while old window open");
            Require(await CloseWindow(boundRealm,oldWindow),"old window close failed");
            Require(await windowWriter.AdvanceAsync(boundRealm,2,digest),"checkpoint before login rotation");
            Require(await BindRuntime("fixture_mutator","fixture_runtime_replacement"),"runtime login rotation");
            Require((await windowReader.ReadAsync(boundRealm)) is {Generation:4,EnvelopeSha256:null},"login rotation did not invalidate checkpoint");
            Require(!await BindRuntime("fixture_runtime_replacement","fixture_mutator"),"retired runtime credential reused");
            Require(!await oldRuntime.OpenRuntimeWindowAsync(Guid.NewGuid()),"retired LOGIN restarted");
            Require(!await oldRuntime.BeginAsync(Guid.NewGuid()),"retired LOGIN began mutation");
            var newWindow=Guid.NewGuid();
            Require(await nextRuntime.OpenRuntimeWindowAsync(newWindow),"replacement runtime denied");
            var op=Guid.NewGuid();
            Require(await nextRuntime.BeginAsync(op),"replacement mutation denied");
            async Task<bool> Complete(NpgsqlDataSource db,Guid operation)
            {
                await using var cmd=db.CreateCommand("SELECT recovery_authority.complete_mutation(@realm,@operation)");
                cmd.Parameters.AddWithValue("realm",boundRealm);cmd.Parameters.AddWithValue("operation",operation);
                return await cmd.ExecuteScalarAsync() is true;
            }
            Require(!await Complete(mutator,op),"retired LOGIN completed replacement mutation");
            Require(await Complete(replacement,op),"replacement completion denied");
            Require(!await Complete(replacement,newWindow),"replacement closed runtime window");
            Require(await CloseWindow(boundRealm,newWindow),"replacement owner closure");
            Require(!await oldRuntime.OpenRuntimeWindowAsync(Guid.NewGuid()),"retired LOGIN restarted after replacement closed");
            await Exec(store,"REVOKE mystic_recovery_mutator FROM fixture_runtime_replacement; GRANT mystic_recovery_reader TO fixture_runtime_replacement; GRANT USAGE ON SCHEMA recovery_authority TO fixture_runtime_replacement; GRANT EXECUTE ON FUNCTION recovery_authority.open_runtime_window(text,uuid),recovery_authority.begin_mutation(text,uuid) TO fixture_runtime_replacement");
            Require(!await nextRuntime.OpenRuntimeWindowAsync(Guid.NewGuid()),"changed capability admitted");
            Require(!await nextRuntime.BeginAsync(Guid.NewGuid()),"changed capability mutated");
        }
        Console.WriteLine("Runtime login retirement smoke passed: owner CAS, rotation denial with active window, generation invalidation, old LOGIN startup/mutation/completion refusal, retired identity tombstone, role drift denial. No storage fencing or activation.");
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.OfflineHold.Sql")
            ??throw new Exception("Offline hold SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        const string holdRealm="offline-hold-fixture";
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('offline-hold-fixture',0,NULL)");
        await Exec(store,"CREATE ROLE fixture_hold_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT mystic_recovery_mutator TO fixture_hold_runtime; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_hold_runtime");
        async Task<bool> HoldCall(string realm,Guid id,bool cancel=false)
        {
            await using var cmd=offlineOwner.CreateCommand(cancel?
                "SELECT recovery_authority.cancel_offline_hold(@realm,@id)":"SELECT recovery_authority.enter_offline_hold(@realm,@id)");
            cmd.Parameters.AddWithValue("realm",realm);cmd.Parameters.AddWithValue("id",id);
            return await cmd.ExecuteScalarAsync() is true;
        }
        var holdA=Guid.NewGuid();var holdB=Guid.NewGuid();
        await Denied(mutator,$"SELECT recovery_authority.enter_offline_hold('{holdRealm}','{holdA:D}')");
        await Denied(publisher,$"SELECT recovery_authority.cancel_offline_hold('{holdRealm}','{holdA:D}')");
        Require(!await HoldCall(holdRealm,holdA),"nonexclusive realm held");
        Require(await EnableExclusive(holdRealm),"hold realm enrollment");
        Require(!await HoldCall(holdRealm,holdA),"unbound realm held");
        await using(var bind=offlineOwner.CreateCommand("SELECT recovery_authority.bind_runtime_login('offline-hold-fixture',NULL,'fixture_hold_runtime')"))
            Require(await bind.ExecuteScalarAsync() is true,"hold runtime binding");
        await using var holdRuntime=Login(supplied.Database,"fixture_hold_runtime");
        var holdGuard=new AuthRecoveryMutationGuard(holdRuntime,holdRealm);
        var priorWindow=Guid.NewGuid();
        Require(await holdGuard.OpenRuntimeWindowAsync(priorWindow),"initial hold runtime admission");
        Require(!await HoldCall(holdRealm,holdA),"hold admitted with active runtime");
        Require(await CloseWindow(holdRealm,priorWindow),"hold fixture close");
        Require(await windowWriter.AdvanceAsync(holdRealm,2,digest),"hold initial checkpoint");
        var holds=await Task.WhenAll(HoldCall(holdRealm,holdA),HoldCall(holdRealm,holdB));
        Require(holds.Count(x=>x)==1,"concurrent hold not exclusive");
        var activeHold=holds[0]?holdA:holdB;
        Require((await windowReader.ReadAsync(holdRealm)) is {Generation:4,EnvelopeSha256:null},"hold did not invalidate checkpoint");
        Require(!await holdGuard.OpenRuntimeWindowAsync(Guid.NewGuid()),"held runtime started");
        Require(!await holdGuard.BeginAsync(Guid.NewGuid()),"held runtime mutated");
        Require(await windowWriter.AdvanceAsync(holdRealm,4,digest),"hold prevented offline checkpoint");
        await using(var freshHoldRuntime=Login(supplied.Database,"fixture_hold_runtime"))
            Require(!await new AuthRecoveryMutationGuard(freshHoldRuntime,holdRealm).OpenRuntimeWindowAsync(Guid.NewGuid()),"hold lost on reconnect");
        Require(!await HoldCall("foreign",activeHold,true),"foreign hold cancelled");
        Require(!await HoldCall(holdRealm,Guid.NewGuid(),true),"unknown hold cancelled");
        Require(await HoldCall(holdRealm,activeHold,true),"exact owner cancellation failed");
        Require((await windowReader.ReadAsync(holdRealm)) is {Generation:6,EnvelopeSha256:null},"cancel did not invalidate checkpoint");
        Require(!await HoldCall(holdRealm,activeHold,true),"cancellation replay");
        Require(!await HoldCall(holdRealm,activeHold),"hold ID reused");
        var resumed=Guid.NewGuid();
        Require(await holdGuard.OpenRuntimeWindowAsync(resumed),"ordinary runtime denied after explicit cancellation");
        Require(await CloseWindow(holdRealm,resumed),"hold fixture cleanup");
        Console.WriteLine("Offline hold smoke passed: owner-only, bound exclusive realm, active-runtime denial, concurrent one-use hold, checkpoint publication without startup, restart persistence, exact cancellation and generation invalidation. No activation.");
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.CutoverPreparation.Sql")
            ??throw new Exception("Cutover preparation SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        // Disposable synthetic authority data. Actual candidate remeasurement,
        // external fencing/custody and runtime activation are still separate gates.
        const string cutoverRealm="cutover-preparation-fixture";
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('cutover-preparation-fixture',0,NULL)");
        foreach(var role in new[]{"fixture_cutover_old","fixture_cutover_new"})
            await Exec(store,"CREATE ROLE "+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT mystic_recovery_mutator TO "+role+"; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO "+role);
        await Exec(store,"CREATE ROLE fixture_cutover_target LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_cutover_target; GRANT USAGE ON SCHEMA recovery_authority TO fixture_cutover_target; GRANT EXECUTE ON FUNCTION recovery_authority.acknowledge_activation_target(text,bigint,uuid,uuid,uuid,text) TO fixture_cutover_target");
        Require(await EnableExclusive(cutoverRealm),"cutover exclusive enrollment");
        await using(var bind=offlineOwner.CreateCommand("SELECT recovery_authority.bind_runtime_login('cutover-preparation-fixture',NULL,'fixture_cutover_old')"))
            Require(await bind.ExecuteScalarAsync() is true,"cutover old login binding");
        var cutHold=Guid.NewGuid();var cutHandoff=Guid.NewGuid();var cutReview=Guid.NewGuid();var cutTarget=Guid.NewGuid();
        Require(await HoldCall(cutoverRealm,cutHold),"cutover offline hold");
        Require(await windowWriter.AdvanceAsync(cutoverRealm,2,digest),"cutover checkpoint");
        var cutChallenge=AuthRecoveryAuthority.NewChallenge();
        var cutCandidate=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var cutEvidence=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        await using(var consume=consumerStore.CreateCommand("SELECT recovery_authority.consume_challenge(@realm,3,@digest,@challenge)"))
        {
            consume.Parameters.AddWithValue("realm",cutoverRealm);consume.Parameters.AddWithValue("digest",digest);consume.Parameters.AddWithValue("challenge",cutChallenge);
            Require(await consume.ExecuteScalarAsync() is true,"cutover consume");
        }
        await using(var reg=offlineOwner.CreateCommand("SELECT recovery_authority.register_activation_target(@realm,@target,'fixture_cutover_target'::name)"))
        {
            reg.Parameters.AddWithValue("realm",cutoverRealm);reg.Parameters.AddWithValue("target",cutTarget);
            Require(await reg.ExecuteScalarAsync() is true,"cutover target registration");
        }
        async Task<bool> ReviewCall(NpgsqlDataSource source,string function)
        {
            await using var cmd=source.CreateCommand(function switch {
                "approve"=>"SELECT recovery_authority.approve_activation_review(@realm,3,@digest,@challenge,@candidate,@target,@review)",
                "claim"=>"SELECT recovery_authority.claim_activation_review(@realm,3,@digest,@challenge,@candidate,@target,@review)",
                "reserve"=>"SELECT recovery_authority.reserve_activation_handoff(@realm,3,@digest,@challenge,@candidate,@target,@review,@handoff)",
                "ack"=>"SELECT recovery_authority.acknowledge_activation_target(@realm,3,@target,@review,@handoff,@candidate)",
                _=>throw new ArgumentException()});
            cmd.Parameters.AddWithValue("realm",cutoverRealm);cmd.Parameters.AddWithValue("digest",digest);
            cmd.Parameters.AddWithValue("challenge",cutChallenge);cmd.Parameters.AddWithValue("candidate",cutCandidate);
            cmd.Parameters.AddWithValue("target",cutTarget);cmd.Parameters.AddWithValue("review",cutReview);cmd.Parameters.AddWithValue("handoff",cutHandoff);
            return await cmd.ExecuteScalarAsync() is true;
        }
        async Task<bool> PrepareCutover(NpgsqlDataSource source,Guid hold,string candidate,string expected,string next)
        {
            await using var cmd=source.CreateCommand("SELECT recovery_authority.prepare_runtime_cutover(@realm,@hold,@handoff,3,@review,@target,@candidate,@expected,@next,@evidence)");
            cmd.Parameters.AddWithValue("realm",cutoverRealm);cmd.Parameters.AddWithValue("hold",hold);
            cmd.Parameters.AddWithValue("handoff",cutHandoff);cmd.Parameters.AddWithValue("review",cutReview);
            cmd.Parameters.AddWithValue("target",cutTarget);cmd.Parameters.AddWithValue("candidate",candidate);
            cmd.Parameters.AddWithValue("expected",expected);cmd.Parameters.AddWithValue("next",next);
            cmd.Parameters.AddWithValue("evidence",cutEvidence);
            return await cmd.ExecuteScalarAsync() is true;
        }
        await using var cutCoordinator=Login(supplied.Database,"fixture_activation_coordinator");
        await using var cutTargetStore=Login(supplied.Database,"fixture_cutover_target");
        await using var cutOld=Login(supplied.Database,"fixture_cutover_old");
        await using var cutNew=Login(supplied.Database,"fixture_cutover_new");
        Require(await ReviewCall(offlineOwner,"approve"),"cutover approval");
        Require(await ReviewCall(cutCoordinator,"claim"),"cutover claim");
        Require(await ReviewCall(cutCoordinator,"reserve"),"cutover reservation");
        Require(!await PrepareCutover(offlineOwner,cutHold,cutCandidate,"fixture_cutover_old","fixture_cutover_new"),"unacknowledged target prepared");
        Require(await ReviewCall(cutTargetStore,"ack"),"cutover acknowledgement");
        var unauthorized=false;
        try{await PrepareCutover(cutCoordinator,cutHold,cutCandidate,"fixture_cutover_old","fixture_cutover_new");}
        catch(PostgresException e) when(e.SqlState=="42501"){unauthorized=true;}
        Require(unauthorized,"coordinator prepared cutover");
        Require(!await PrepareCutover(offlineOwner,Guid.NewGuid(),cutCandidate,"fixture_cutover_old","fixture_cutover_new"),"foreign hold prepared");
        Require(!await PrepareCutover(offlineOwner,cutHold,new string('A',64),"fixture_cutover_old","fixture_cutover_new"),"wrong candidate prepared");
        Require(!await PrepareCutover(offlineOwner,cutHold,cutCandidate,"fixture_mutator","fixture_cutover_new"),"wrong old LOGIN prepared");
        Require(!await PrepareCutover(offlineOwner,cutHold,cutCandidate,"fixture_cutover_old","fixture_cutover_target"),"target mixed with runtime");
        var preparations=await Task.WhenAll(
            PrepareCutover(offlineOwner,cutHold,cutCandidate,"fixture_cutover_old","fixture_cutover_new"),
            PrepareCutover(offlineOwner,cutHold,cutCandidate,"fixture_cutover_old","fixture_cutover_new"));
        Require(preparations.Count(x=>x)==1,"cutover preparation not single-use");
        Require((await windowReader.ReadAsync(cutoverRealm)) is {Generation:5,EnvelopeSha256:null},"cutover generation not burned");
        Require(!await new AuthRecoveryMutationGuard(cutOld,cutoverRealm).OpenRuntimeWindowAsync(Guid.NewGuid()),"old runtime admitted");
        Require(!await new AuthRecoveryMutationGuard(cutNew,cutoverRealm).OpenRuntimeWindowAsync(Guid.NewGuid()),"prepared successor prematurely admitted");
        Require(!await new AuthRecoveryMutationGuard(cutNew,cutoverRealm).BeginAsync(Guid.NewGuid()),"prepared successor prematurely mutated");
        Require(!await HoldCall(cutoverRealm,cutHold,true),"prepared hold cancelled");
        await using(var abandon=offlineOwner.CreateCommand("SELECT recovery_authority.abandon_activation_handoff(@realm,@handoff)"))
        {
            abandon.Parameters.AddWithValue("realm",cutoverRealm);abandon.Parameters.AddWithValue("handoff",cutHandoff);
            Require(await abandon.ExecuteScalarAsync() is false,"prepared handoff abandoned through generic path");
        }
        await using(var proof=store.CreateCommand("SELECT count(*) FROM recovery_authority.cutover_preparation c JOIN recovery_authority.runtime_login_binding o ON o.realm=c.realm AND o.login_oid=c.old_login_oid JOIN recovery_authority.runtime_login_binding n ON n.realm=c.realm AND n.login_oid=c.new_login_oid WHERE c.realm=@realm AND c.evidence_sha256=@evidence AND o.retired_at IS NOT NULL AND n.retired_at IS NULL"))
        {
            proof.Parameters.AddWithValue("realm",cutoverRealm);proof.Parameters.AddWithValue("evidence",cutEvidence);
            Require(Convert.ToInt64(await proof.ExecuteScalarAsync())==1,"cutover durable receipt missing");
        }
        Console.WriteLine("Cutover preparation smoke passed: exact hold/handoff/acknowledged target, owner-only, atomic identity rotation, evidence digest, replay denial, old and new runtime blocked, generic cancellation denied. No activation.");
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.StartupIntent.Sql")
            ??throw new Exception("Startup intent SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        var intentId=Guid.NewGuid();
        async Task<bool> StartupIntentCall(NpgsqlDataSource source,bool issue,Guid id,string candidate,string evidence)
        {
            await using var cmd=source.CreateCommand(issue?
                "SELECT recovery_authority.issue_startup_intent(@realm,@hold,@handoff,@intent,@candidate,@evidence)":
                "SELECT recovery_authority.claim_startup_intent(@realm,@hold,@handoff,@intent,@candidate,@evidence)");
            cmd.Parameters.AddWithValue("realm",cutoverRealm);cmd.Parameters.AddWithValue("hold",cutHold);
            cmd.Parameters.AddWithValue("handoff",cutHandoff);cmd.Parameters.AddWithValue("intent",id);
            cmd.Parameters.AddWithValue("candidate",candidate);cmd.Parameters.AddWithValue("evidence",evidence);
            return await cmd.ExecuteScalarAsync() is true;
        }
        Require(!await StartupIntentCall(cutNew,false,intentId,cutCandidate,cutEvidence),"unissued startup intent claimed");
        var intentUnauthorized=false;
        try{await StartupIntentCall(cutNew,true,intentId,cutCandidate,cutEvidence);}
        catch(PostgresException e) when(e.SqlState=="42501"){intentUnauthorized=true;}
        Require(intentUnauthorized,"runtime issued own startup intent");
        Require(!await StartupIntentCall(offlineOwner,true,intentId,new string('A',64),cutEvidence),"wrong candidate intent issued");
        Require(!await StartupIntentCall(offlineOwner,true,intentId,cutCandidate,new string('B',64)),"wrong evidence intent issued");
        Require(await StartupIntentCall(offlineOwner,true,intentId,cutCandidate,cutEvidence),"owner startup intent issuance");
        Require(!await StartupIntentCall(offlineOwner,true,Guid.NewGuid(),cutCandidate,cutEvidence),"second intent issued");
        Require(!await StartupIntentCall(cutOld,false,intentId,cutCandidate,cutEvidence),"retired runtime claimed intent");
        Require(!await StartupIntentCall(cutNew,false,Guid.NewGuid(),cutCandidate,cutEvidence),"wrong intent claimed");
        Require(!await StartupIntentCall(cutNew,false,intentId,cutCandidate,new string('B',64)),"wrong evidence claimed");
        // Test a live role drift without weakening the durable hold.
        await Exec(store,"GRANT mystic_recovery_reader TO fixture_cutover_new");
        try{Require(!await StartupIntentCall(cutNew,false,intentId,cutCandidate,cutEvidence),"mixed successor role claimed intent");}
        finally{await Exec(store,"REVOKE mystic_recovery_reader FROM fixture_cutover_new");}
        var intentClaims=await Task.WhenAll(
            StartupIntentCall(cutNew,false,intentId,cutCandidate,cutEvidence),
            StartupIntentCall(cutNew,false,intentId,cutCandidate,cutEvidence));
        Require(intentClaims.Count(x=>x)==1,"startup intent claim not single-use");
        await using(var freshCutRuntime=Login(supplied.Database,"fixture_cutover_new"))
            Require(!await StartupIntentCall(freshCutRuntime,false,intentId,cutCandidate,cutEvidence),"startup intent replay after reconnect");
        Require(!await new AuthRecoveryMutationGuard(cutNew,cutoverRealm).OpenRuntimeWindowAsync(Guid.NewGuid()),"claimed intent admitted ordinary startup");
        Require(!await new AuthRecoveryMutationGuard(cutNew,cutoverRealm).BeginAsync(Guid.NewGuid()),"claimed intent admitted mutation");
        Require(!await HoldCall(cutoverRealm,cutHold,true),"claimed intent released hold");
        Require(!await windowWriter.AdvanceAsync(cutoverRealm,5,digest),"claimed intent allowed checkpoint publication");
        Require((await windowReader.ReadAsync(cutoverRealm)) is {Generation:5,EnvelopeSha256:null},"claim changed generation");
        Console.WriteLine("Startup intent smoke passed: exact owner-issued bounded intent, successor-only claim, role drift denial, concurrent single-use, replay refusal, held startup/mutations/publication. No activation.");
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.FailedCutover.Sql")
            ??throw new Exception("Failed cutover reconciliation SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        // Disposable failure scenario after a claimed intent: old and failed
        // identities may not be reused, even if the intent has expired.
        await Exec(store,"CREATE ROLE fixture_cutover_retry LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT mystic_recovery_mutator TO fixture_cutover_retry; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_cutover_retry");
        var retryHold=Guid.NewGuid();
        var retryEvidence=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        async Task<bool> ReconcileCutover(NpgsqlDataSource source,Guid oldHold,Guid nextHold,long gen,string expected,string next)
        {
            await using var cmd=source.CreateCommand("SELECT recovery_authority.reconcile_failed_cutover(@realm,@hold,@handoff,@gen,@expected,@next,@newhold,@evidence)");
            cmd.Parameters.AddWithValue("realm",cutoverRealm);cmd.Parameters.AddWithValue("hold",oldHold);
            cmd.Parameters.AddWithValue("handoff",cutHandoff);cmd.Parameters.AddWithValue("gen",gen);
            cmd.Parameters.AddWithValue("expected",expected);cmd.Parameters.AddWithValue("next",next);
            cmd.Parameters.AddWithValue("newhold",nextHold);cmd.Parameters.AddWithValue("evidence",retryEvidence);
            return await cmd.ExecuteScalarAsync() is true;
        }
        var reconcileUnauthorized=false;
        try{await ReconcileCutover(cutNew,cutHold,retryHold,5,"fixture_cutover_new","fixture_cutover_retry");}
        catch(PostgresException e) when(e.SqlState=="42501"){reconcileUnauthorized=true;}
        Require(reconcileUnauthorized,"failed runtime reconciled its own cutover");
        Require(!await ReconcileCutover(offlineOwner,Guid.NewGuid(),retryHold,5,"fixture_cutover_new","fixture_cutover_retry"),"wrong hold reconciled");
        Require(!await ReconcileCutover(offlineOwner,cutHold,retryHold,4,"fixture_cutover_new","fixture_cutover_retry"),"stale generation reconciled");
        Require(!await ReconcileCutover(offlineOwner,cutHold,retryHold,5,"fixture_cutover_old","fixture_cutover_retry"),"wrong failed identity reconciled");
        Require(!await ReconcileCutover(offlineOwner,cutHold,retryHold,5,"fixture_cutover_new","fixture_cutover_old"),"retired old identity reused");
        Require(!await ReconcileCutover(offlineOwner,cutHold,cutHold,5,"fixture_cutover_new","fixture_cutover_retry"),"old hold ID reused");
        await Exec(store,"UPDATE recovery_authority.startup_intent SET expires_at=clock_timestamp()-interval '1 second' WHERE realm='cutover-preparation-fixture'");
        var reconcileAttempts=await Task.WhenAll(
            ReconcileCutover(offlineOwner,cutHold,retryHold,5,"fixture_cutover_new","fixture_cutover_retry"),
            ReconcileCutover(offlineOwner,cutHold,retryHold,5,"fixture_cutover_new","fixture_cutover_retry"));
        Require(reconcileAttempts.Count(x=>x)==1,"failed cutover reconciliation not single-use");
        Require((await windowReader.ReadAsync(cutoverRealm)) is {Generation:6,EnvelopeSha256:null},"reconciliation did not burn generation");
        await using var retryRuntime=Login(supplied.Database,"fixture_cutover_retry");
        foreach(var source in new[]{cutOld,cutNew,retryRuntime})
        {
            var guardAfterFailure=new AuthRecoveryMutationGuard(source,cutoverRealm);
            Require(!await guardAfterFailure.OpenRuntimeWindowAsync(Guid.NewGuid()),"runtime admitted after failed cutover");
            Require(!await guardAfterFailure.BeginAsync(Guid.NewGuid()),"mutation admitted after failed cutover");
        }
        Require(!await StartupIntentCall(cutNew,false,intentId,cutCandidate,cutEvidence),"expired failed intent revived");
        Require(!await HoldCall(cutoverRealm,retryHold,true),"replacement recovery hold released by generic cancellation");
        Require(!await HoldCall(cutoverRealm,cutHold,true),"old hold released twice");
        Require(await windowWriter.AdvanceAsync(cutoverRealm,6,digest),"fresh offline checkpoint prevented");
        Require(!await new AuthRecoveryMutationGuard(retryRuntime,cutoverRealm).OpenRuntimeWindowAsync(Guid.NewGuid()),"checkpoint reopened runtime");
        await using(var audit=store.CreateCommand("SELECT count(*) FROM recovery_authority.failed_cutover_reconciliation x JOIN recovery_authority.offline_hold f ON f.realm=x.realm AND f.hold_id=x.replacement_hold_id JOIN recovery_authority.runtime_login_binding n ON n.realm=x.realm AND n.login_oid=x.replacement_login_oid JOIN recovery_authority.runtime_login_binding o ON o.realm=x.realm AND o.login_oid=x.failed_login_oid WHERE x.realm=@realm AND x.evidence_sha256=@evidence AND f.released_at IS NULL AND n.retired_at IS NULL AND o.retired_at IS NOT NULL"))
        {
            audit.Parameters.AddWithValue("realm",cutoverRealm);audit.Parameters.AddWithValue("evidence",retryEvidence);
            Require(Convert.ToInt64(await audit.ExecuteScalarAsync())==1,"failed cutover receipt missing");
        }
        Console.WriteLine("Failed cutover reconciliation smoke passed: exact owner-only recovery after expired claimed intent, atomic fresh hold and credential rotation, old/failed/retry runtime denied, replay and generic cancellation denied, fresh checkpoint permitted. No activation.");
        // Install the final independent admission migration only after its prerequisites.
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.BoundWindowMutation.Sql")
            ??throw new Exception("Bound window mutation SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.RestoredAdmission.Sql")
            ??throw new Exception("Restored admission SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        using(var stream=typeof(AuthRecoveryAuthoritySmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.PostAdmission.Sql")
            ??throw new Exception("Post-admission SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(store,await reader.ReadToEndAsync());
        await Exec(store,"GRANT EXECUTE ON FUNCTION recovery_authority.reconcile_restored_admission(text,uuid,uuid,bigint,text,text,uuid,text) TO fixture_offline_owner");
        await AuthBackupEnvelopeSmoke.Run(measuredCutover:(db,ring,root,key)=>AuthMeasuredStartupIntentSmoke.Run(store,cs,secret,db,ring,root,key));
        await AuthBackupEnvelopeSmoke.Run(measuredCutover:(db,ring,root,key)=>AuthMeasuredStartupIntentSmoke.Run(store,cs,secret,db,ring,root,key,startActual:true));
        await AuthBackupEnvelopeSmoke.Run(measuredCutover:(db,ring,root,key)=>AuthMeasuredStartupIntentSmoke.Run(store,cs,secret,db,ring,root,key,startActual:true,failAfterStart:true));
        await AuthBackupEnvelopeSmoke.Run(measuredCutover:(db,ring,root,key)=>AuthRestoredProcessDeathSmoke.Run(store,cs,secret,db,ring,root,key));
        // A separate bound realm exercises ordinary guarded admission before,
        // during and after a runtime window, without relying on an active hold.
        const string gatedRealm="bound-window-mutation-fixture";
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('bound-window-mutation-fixture',0,NULL)");
        await Exec(store,"CREATE ROLE fixture_window_gated LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT mystic_recovery_mutator TO fixture_window_gated; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_window_gated");
        Require(await EnableExclusive(gatedRealm),"gated realm enrollment");
        await using(var bind=offlineOwner.CreateCommand("SELECT recovery_authority.bind_runtime_login('bound-window-mutation-fixture',NULL,'fixture_window_gated')"))
            Require(await bind.ExecuteScalarAsync() is true,"gated runtime binding");
        await using var gatedStore=Login(supplied.Database,"fixture_window_gated");
        var gatedGuard=new AuthRecoveryMutationGuard(gatedStore,gatedRealm);
        var gatedOp=Guid.NewGuid();
        Require(!await gatedGuard.BeginAsync(gatedOp),"standalone mutation admitted before runtime");
        await Denied(gatedStore,$"SELECT recovery_authority.record_runtime_mutation_locked('{gatedRealm}','{Guid.NewGuid():D}')");
        Require((await windowReader.ReadAsync(gatedRealm)) is {Generation:1,EnvelopeSha256:null},"denied mutation changed generation");
        var gatedWindow=Guid.NewGuid();
        Require(await gatedGuard.OpenRuntimeWindowAsync(gatedWindow),"bound startup blocked by mutation gate");
        Require(await gatedGuard.BeginAsync(gatedOp),"mutation denied inside bound runtime");
        Require(!await gatedGuard.BeginAsync(gatedOp),"mutation replay admitted");
        Require(!await gatedGuard.OpenRuntimeWindowAsync(Guid.NewGuid()),"second runtime admitted");
        Require(await CloseWindow(gatedRealm,gatedWindow),"owner window close");
        Require(!await gatedGuard.BeginAsync(Guid.NewGuid()),"mutation admitted after window closure");
        Require(!await gatedGuard.OpenRuntimeWindowAsync(Guid.NewGuid()),"unresolved mutation admitted another startup");
        // Preserve the existing receipt completion capability; the real
        // trusted coordinator must verify an original committed Auth receipt.
        await using(var finish=gatedStore.CreateCommand("SELECT recovery_authority.complete_mutation(@realm,@operation)"))
        {
            finish.Parameters.AddWithValue("realm",gatedRealm);finish.Parameters.AddWithValue("operation",gatedOp);
            Require(await finish.ExecuteScalarAsync() is true,"post-closure reconciliation denied");
        }
        var gatedRestart=Guid.NewGuid();
        Require(await gatedGuard.OpenRuntimeWindowAsync(gatedRestart),"reconciled restart denied");
        Require(await CloseWindow(gatedRealm,gatedRestart),"gated restart owner closure");
        Require(!await gatedGuard.BeginAsync(Guid.NewGuid()),"mutation admitted after restart closure");
        Require((await windowReader.ReadAsync(gatedRealm)) is {Generation:4,EnvelopeSha256:null},"unexpected gated generation");
        Console.WriteLine("Bound window mutation smoke passed: no standalone mutation outside an admitted window, private helper denied, exclusive startup and replay, post-closure receipt reconciliation, unchanged generation on denial. No activation.");
        await GuardedRefreshSmoke.Run(store,mutator);
        await ExecutionAuthorityPostgresSmoke.Run(store,cs);
        await GuardedAuthHttpSmoke.Run(store,Login(supplied.Database,"fixture_mutator"));
        Console.WriteLine("Recovery authority smoke passed (independent PostgreSQL CAS, invalidation, restart, fresh signed challenge and realm isolation)");
    }
}
