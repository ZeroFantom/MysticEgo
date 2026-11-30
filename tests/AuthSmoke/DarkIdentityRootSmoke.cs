using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;

internal static class DarkIdentityRootSmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("dark-root-fixture-");
        try
        {
            var options=new DbContextOptionsBuilder<AuthDbContext>()
                .UseSqlite("Data Source="+Path.Combine(dir.FullName,"auth.db")).Options;
            await using(var db=new AuthDbContext(options))
            {
                await db.Database.EnsureCreatedAsync();
                await AccountSecuritySchema.UpgradeAsync(db,default);
            }
            await RunProvider(options);
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();try{dir.Delete(true);}catch{}}
    }
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        using var signer=RSA.Create(2048);
        var pinnedBytes=signer.ExportSubjectPublicKeyInfo();
        using var foreign=RSA.Create(2048);
        using var mobile=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var card=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var candidate=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var unused=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        string Pub(ECDsa k)=>Convert.ToBase64String(k.ExportSubjectPublicKeyInfo());
        var owner=new User{Login="root-pair-fixture-owner",PasswordHash="fixture"};
        var other=new User{Login="root-pair-fixture-other",PasswordHash="fixture"};
        var now=DateTimeOffset.UtcNow;
        const string realm="root-fixture";
        DarkIdentityProof.CanonicalKey(Pub(candidate),out var candidateFingerprint);
        await using(var db=new AuthDbContext(options))
        {
            db.Users.AddRange(owner,other);
            db.DarkIdentityKeys.Add(new DarkIdentityKey{Id=Guid.NewGuid(),UserId=owner.Id,Kind="mobile",
                Realm=realm,PublicKey=Pub(candidate),Fingerprint=candidateFingerprint,CreatedUtc=now.UtcDateTime});
            await db.SaveChangesAsync();
        }
        var grant=new DarkIdentityRootProvisioning.Grant(Guid.NewGuid(),owner.Id,realm,Pub(mobile),Pub(card),
            now.ToUnixTimeSeconds(),now.ToUnixTimeSeconds()+300);
        string Approve(DarkIdentityRootProvisioning.Grant g,RSA? key=null)
            =>Convert.ToBase64String((key??signer).SignData(DarkIdentityRootProvisioning.Payload(g),HashAlgorithmName.SHA256,RSASignaturePadding.Pss));
        string Prove(DarkIdentityRootProvisioning.Grant g,string kind,ECDsa key)
            =>Convert.ToBase64String(key.SignData(DarkIdentityRootProvisioning.Possession(g,kind),HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
        async Task<bool> Try(DarkIdentityRootProvisioning.Grant g,string? approval=null,string? mobileProof=null,string? cardProof=null,string expected=realm,DateTimeOffset? time=null)
        {
            using var pinned=RSA.Create();pinned.ImportSubjectPublicKeyInfo(pinnedBytes,out _);
            await using var db=new AuthDbContext(options);
            return await new DarkIdentityRootProvisioning(db,pinned).ProvisionAsync(g,approval??Approve(g),
                mobileProof??Prove(g,"mobile",mobile),cardProof??Prove(g,"darkcard",card),expected,time??now,default);
        }
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        Require(!await Try(grant,approval:Approve(grant,foreign)),"Untrusted provisioner approved root");
        Require(!await Try(grant,cardProof:Prove(grant,"mobile",card)),"Wrong root proof domain accepted");
        Require(!await Try(grant,cardProof:"")&&!await Try(grant,expected:"foreign"),"Missing card proof or wrong realm accepted");
        Require(!await Try(grant,time:now.AddMinutes(6)),"Expired root approval accepted");
        Require(!await Try(grant with{Owner=other.Id},approval:Approve(grant)),"Approval transferred to foreign owner");
        var same=grant with{CardPublicKey=Pub(mobile)};
        Require(!await Try(same,cardProof:Prove(same,"darkcard",mobile)),"Single key used as both roots");
        var candidateGrant=grant with{MobilePublicKey=Pub(candidate)};
        Require(!await Try(candidateGrant,mobileProof:Prove(candidateGrant,"mobile",candidate)),"Candidate promoted to root");
        await using(var db=new AuthDbContext(options))
            Require(!await db.Set<DarkIdentityRootKey>().AnyAsync(x=>x.UserId==owner.Id),"Failed proof created partial roots");
        // Precompute proofs so the two tasks do not share signing handles concurrently.
        var a=Approve(grant);var m=Prove(grant,"mobile",mobile);var c=Prove(grant,"darkcard",card);
        var results=await Task.WhenAll(Try(grant,a,m,c),Try(grant,a,m,c));
        Require(results.Count(x=>x)==1,"Root enrollment was not exactly once");
        Require(!await Try(grant,a,m,c),"Root approval replay accepted");
        var reused=grant with{Id=Guid.NewGuid(),Owner=other.Id,CardPublicKey=Pub(unused)};
        Require(!await Try(reused,cardProof:Prove(reused,"darkcard",unused)),"Root reused across accounts");
        var replacement=grant with{Id=Guid.NewGuid(),CardPublicKey=Pub(unused)};
        Require(!await Try(replacement,cardProof:Prove(replacement,"darkcard",unused)),"Initial grant overwrote roots");
        await using(var db=new AuthDbContext(options))
        {
            var roots=await db.Set<DarkIdentityRootKey>().Where(x=>x.UserId==owner.Id).ToListAsync();
            Require(roots.Count==2&&roots.All(x=>x.ProvisioningId==grant.Id&&x.Realm==realm&&x.RevokedUtc==null)&&
                roots.Any(x=>x.Kind=="mobile"&&x.PublicKey==Pub(mobile))&&roots.Any(x=>x.Kind=="darkcard"&&x.PublicKey==Pub(card)),
                "Root pair persistence incorrect");
            Require(await db.DarkIdentityKeys.AnyAsync(x=>x.UserId==owner.Id&&x.Fingerprint==candidateFingerprint)&&
                !await db.RefreshTokens.AnyAsync(x=>x.UserId==owner.Id),"Provisioning altered candidate or issued session");
        }
        Console.WriteLine("DarkIdentity root provisioning smoke passed (pinned approval, distinct root proofs, replay and candidate isolation)");
    }
}
