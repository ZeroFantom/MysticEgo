using System.Security.Cryptography;
using Npgsql;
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
        var cs=new NpgsqlConnectionStringBuilder{Host="127.0.0.1",Port=55433,Database="mysticego_recovery_authority_ci",
            Username="mystic_test",Password=supplied.Password,Pooling=false,Timeout=5,CommandTimeout=15}.ConnectionString;
        await using var store=NpgsqlDataSource.Create(cs);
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
            CREATE ROLE fixture_auth_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            CREATE ROLE fixture_auth_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            CREATE ROLE fixture_attester LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            CREATE ROLE fixture_publisher LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
            GRANT mystic_recovery_reader TO fixture_attester;
            GRANT mystic_recovery_publisher TO fixture_publisher;
            REVOKE ALL ON DATABASE mysticego_recovery_authority_ci FROM PUBLIC;
            GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_attester,fixture_publisher;
            REVOKE ALL ON SCHEMA public FROM PUBLIC;
            """);
        foreach(var role in new[]{"fixture_auth_runtime","fixture_auth_migrator","fixture_attester","fixture_publisher"})
            await Exec(store,"ALTER ROLE "+role+" PASSWORD '"+secret+"'");
        // The exact reference SQL is embedded in the smoke project and exercised, not duplicated.
        var assembly=typeof(AuthRecoveryAuthoritySmoke).Assembly;
        using(var stream=assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.Sql")??
            throw new Exception("Recovery authority provisioning resource missing."))
        using(var reader=new StreamReader(stream))
            await Exec(store,await reader.ReadToEndAsync());
        await Exec(store,"INSERT INTO recovery_authority.realm_state VALUES ('fixture',0,NULL),('foreign',0,NULL)");
        await Exec(store,"CREATE DATABASE mysticego_auth_role_ci");
        await Exec(store,"REVOKE ALL ON DATABASE mysticego_auth_role_ci FROM PUBLIC; GRANT CONNECT ON DATABASE mysticego_auth_role_ci TO fixture_auth_runtime,fixture_auth_migrator");
        NpgsqlDataSource Login(string db,string role)=>NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(cs){
            Database=db,Username=role,Password=secret,Pooling=false}.ConnectionString);
        await using var attester=Login(supplied.Database,"fixture_attester");
        await using var publisher=Login(supplied.Database,"fixture_publisher");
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
        foreach(var role in new[]{"fixture_attester","fixture_publisher"})
        {
            await using var wrongDb=Login("mysticego_auth_role_ci",role);
            await Denied(wrongDb,"SELECT 1");
        }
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
        Require(!Verify(old,challenge,3,oldBytes),"old generation accepted");
        Require(!Verify(old,nonce2,1,oldBytes),"old challenge accepted");
        Require((await restarted.ReadAsync("foreign")) is {Generation:0,EnvelopeSha256:null},"cross realm modification");
        Console.WriteLine("Recovery authority smoke passed (independent PostgreSQL CAS, invalidation, restart, fresh signed challenge and realm isolation)");
    }
}
