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
        // Fixture administrator only. No schema creation from runtime/backup code.
        await using(var setup=store.CreateCommand("""
            CREATE SCHEMA recovery_authority;
            CREATE TABLE recovery_authority.realm_state(
                realm text PRIMARY KEY, generation bigint NOT NULL CHECK(generation>=0),
                envelope_sha256 text NULL CHECK(envelope_sha256 ~ '^[0-9A-F]{64}$'),
                CHECK(generation>0 OR envelope_sha256 IS NULL));
            INSERT INTO recovery_authority.realm_state VALUES ('fixture',0,NULL),('foreign',0,NULL);
            """))
            await setup.ExecuteNonQueryAsync();
        var authority=new AuthRecoveryAuthority(store);
        var oldBytes=RandomNumberGenerator.GetBytes(64);
        var newBytes=RandomNumberGenerator.GetBytes(64);
        string Hash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes));
        using var signer=RSA.Create(2048);using var verifier=RSA.Create();
        verifier.ImportSubjectPublicKeyInfo(signer.ExportSubjectPublicKeyInfo(),out _);
        var challenge=AuthRecoveryAuthority.NewChallenge();
        Require(await authority.AttestAsync("fixture",challenge,signer)==null,"initial state attested");
        Require(!await authority.AdvanceAsync("missing",0,Hash(oldBytes)),"missing realm created");
        Require(await authority.AdvanceAsync("fixture",0,Hash(oldBytes)),"first checkpoint failed");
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
        var results=await Task.WhenAll(authority.AdvanceAsync("fixture",1,null),authority.AdvanceAsync("fixture",1,null));
        Require(results.Count(x=>x)==1,"concurrent CAS not atomic");
        var restarted=new AuthRecoveryAuthority(store);
        Require((await restarted.ReadAsync("fixture")) is {Generation:2,EnvelopeSha256:null},"invalidation not durable");
        Require(await restarted.AttestAsync("fixture",AuthRecoveryAuthority.NewChallenge(),signer)==null,"invalidated state signed");
        Require(!await restarted.AdvanceAsync("fixture",1,Hash(oldBytes)),"stale writer accepted");
        Require(await restarted.AdvanceAsync("fixture",2,Hash(newBytes)),"publish new state failed");
        var nonce2=AuthRecoveryAuthority.NewChallenge();
        var current=(await restarted.AttestAsync("fixture",nonce2,signer))!;
        Require(current.Generation==3&&Verify(current,nonce2,3,newBytes),"current proof invalid");
        Require(!Verify(old,challenge,3,oldBytes),"old generation accepted");
        Require(!Verify(old,nonce2,1,oldBytes),"old challenge accepted");
        Require((await restarted.ReadAsync("foreign")) is {Generation:0,EnvelopeSha256:null},"cross realm modification");
        Console.WriteLine("Recovery authority smoke passed (independent PostgreSQL CAS, invalidation, restart, fresh signed challenge and realm isolation)");
    }
}
