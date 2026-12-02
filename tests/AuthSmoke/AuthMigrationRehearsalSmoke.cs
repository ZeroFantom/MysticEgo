using System.Security.Cryptography;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Npgsql;

internal static class AuthMigrationRehearsalSmoke
{
    public static async Task Run()
    {
        var raw=Environment.GetEnvironmentVariable("MYSTICEGO_AUTH_RECOVERY_TEST_POSTGRES");
        if(string.IsNullOrWhiteSpace(raw))throw new Exception("Dedicated migration fixture required.");
        var dir=Directory.CreateTempSubdirectory("mystic-auth-transfer-").FullName;
        try
        {
            var path=Path.Combine(dir,"auth.db");
            var now=new DateTime(2026,1,1,0,0,0,DateTimeKind.Utc);
            const string password = "Synthetic-fixture!2026";
            var passwordHash = new Models.Autorization.Security.VersionedPasswordHasher().Hash(password);
            var active=new User{Login="fixture-active",PasswordHash=passwordHash,CreatedAt=now};
            var disabled=new User{Login="fixture-disabled",PasswordHash=passwordHash,CreatedAt=now,IsActive=false};
            var identity=new ManagedIdentity{Name="fixture-node",SecretHash="synthetic",Enabled=false,CreatedUtc=now};
            var revoked=Guid.NewGuid();
            var options=new DbContextOptionsBuilder<AuthDbContext>().UseSqlite(new SqliteConnectionStringBuilder{
                DataSource=path,Pooling=false}.ConnectionString).Options;
            await using(var db=new AuthDbContext(options))
            {
                await db.Database.EnsureCreatedAsync();
                db.Users.AddRange(active,disabled);db.ManagedIdentities.Add(identity);await db.SaveChangesAsync();
                db.RefreshTokens.Add(new RefreshToken{Id=8,UserId=active.Id,SessionId=Guid.NewGuid(),Token="synthetic-live",CreatedAt=now,ExpiresAt=now.AddDays(1)});
                var removed=new RefreshToken{Id=80,UserId=active.Id,SessionId=revoked,Token="synthetic-revoked",CreatedAt=now,ExpiresAt=now.AddDays(1)};
                db.RefreshTokens.Add(removed);await db.SaveChangesAsync();db.RefreshTokens.Remove(removed);
                db.ConsumedRefreshTokens.Add(new ConsumedRefreshToken{TokenHash=new string('a',64),UserId=active.Id,SessionId=revoked,ExpiresUtc=now.AddDays(1)});
                db.Set<WorkloadKeyState>().Add(new WorkloadKeyState{IdentityId=identity.Id,Revision=9,KeyId=new string('b',43),Revoked=true});
                db.Set<AccountTotpFactor>().Add(new AccountTotpFactor{UserId=disabled.Id,FactorId=Guid.NewGuid(),ProtectedSeed="synthetic-protected",Enabled=false,LastCounter=900});
                db.Set<AccountPasskey>().Add(new AccountPasskey{UserId=disabled.Id,CredentialHash=new string('c',64),Realm="fixture",
                    RpId="fixture.invalid",CredentialId="synthetic-id",PublicKey="synthetic-public",CreatedUtc=now,RevokedUtc=now,SignCount=7});
                db.Set<PersonAccountBinding>().Add(new PersonAccountBinding{PersonId=Guid.NewGuid(),UserId=disabled.Id,CreatedUtc=now});
                db.Set<AccountKycState>().Add(new AccountKycState{UserId=disabled.Id,AttemptId=Guid.NewGuid(),State="revoked",Revision=4,UpdatedUtc=now});
                await db.SaveChangesAsync();
            }
            async Task Empty()
            {
                var cs=new NpgsqlConnectionStringBuilder(raw);
                if(cs.Host!="127.0.0.1"||cs.Port!=55432||cs.Database!="mysticego_recovery_ci"||cs.Username!="mystic_test")
                    throw new Exception("Dedicated target required.");
                await using var conn=new NpgsqlConnection(cs.ConnectionString);await conn.OpenAsync();
                await using var cmd=new NpgsqlCommand("SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'",conn);
                if(Convert.ToInt64(await cmd.ExecuteScalarAsync())!=0)throw new Exception("Rehearsal left target objects.");
            }
            var before=SHA256.HashData(File.ReadAllBytes(path));
            var report=await AuthMigrationRehearsal.VerifyAsync(path,raw);
            if(!report.ValuesMatched||report.TransferReady||report.SequencesChecked<1||
                report.Tables.Length!=AuthMigrationPreflight.Contracts().Length||
                report.Tables.Single(x=>x.Table=="users").Rows!=2||
                new[]{"refresh_tokens","consumed_refresh_tokens","workload_key_states","account_totp_factors","account_passkeys","person_account_bindings","account_kyc_states"}
                    .Any(name=>report.Tables.Single(t=>t.Table==name).Rows!=1))
                throw new Exception("Expected security transfer coverage absent.");
            if(!SHA256.HashData(File.ReadAllBytes(path)).SequenceEqual(before))throw new Exception("Source changed.");
            await Empty();
            await using(var db=new AuthDbContext(options))
            {
                var user=await db.Users.SingleAsync(u=>u.Id==active.Id);user.CreatedAt=now.AddTicks(1);await db.SaveChangesAsync();
            }
            var rejected=false;
            try{await AuthMigrationRehearsal.VerifyAsync(path,raw);}
            catch(InvalidOperationException e) when(e.Message=="Unsupported UTC timestamp precision or format."){rejected=true;}
            if(!rejected)throw new Exception("Lossy timestamp accepted.");
            await Empty();
            await using(var db=new AuthDbContext(options))
            {
                var user=await db.Users.SingleAsync(u=>u.Id==active.Id);user.CreatedAt=now;
                var state=await db.Set<WorkloadKeyState>().SingleAsync();state.KeyId=new string('b',64);
                await db.SaveChangesAsync();
            }
            rejected=false;
            try{await AuthMigrationRehearsal.VerifyAsync(path,raw);}
            catch(PostgresException e) when(e.SqlState=="22001"){rejected=true;}
            if(!rejected)throw new Exception("Oversized legacy credential identifier accepted.");
            await Empty();
            await using(var db=new AuthDbContext(options))
            {
                var state=await db.Set<WorkloadKeyState>().SingleAsync();
                state.KeyId=new string('b',43);
                await db.SaveChangesAsync();
            }
            await AuthMigrationCutoverSmoke.Run(path,dir,raw,active,disabled,password);
            Console.WriteLine("Auth transfer rehearsal passed (model tables, typed row checks, security records, sequence high-water, rollback, precision rejection)");
        }
        finally{Directory.Delete(dir,true);}
    }
}
