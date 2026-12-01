using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Microsoft.Extensions.Configuration;

internal static class AuthBackupEnvelopeSmoke
{
    public static async Task Run()
    {
        if(OperatingSystem.IsWindows())return;
        var root=Directory.CreateTempSubdirectory("auth-backup-fixture-").FullName;
        var key=RandomNumberGenerator.GetBytes(32);var wrong=RandomNumberGenerator.GetBytes(32);
        const UnixFileMode fileMode=UnixFileMode.UserRead|UnixFileMode.UserWrite;
        const UnixFileMode dirMode=fileMode|UnixFileMode.UserExecute;
        try
        {
            File.SetUnixFileMode(root,dirMode);
            var ring=Directory.CreateDirectory(Path.Combine(root,"ring"),dirMode).FullName;
            var certPath=Path.Combine(root,"wrap.pfx");var passPath=Path.Combine(root,"wrap.password");
            const string password="fixture-only-wrapping-password";
            using var rsa=RSA.Create(2048);
            using var cert=new CertificateRequest("CN=Backup fixture",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1)
                .CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1),DateTimeOffset.UtcNow.AddDays(7));
            File.WriteAllBytes(certPath,cert.Export(X509ContentType.Pfx,password));File.WriteAllText(passPath,password);
            File.SetUnixFileMode(certPath,fileMode);File.SetUnixFileMode(passPath,fileMode);
            ServiceProvider Build(string path)
            {
                var services=new ServiceCollection();services.AddLogging();
                var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
                    ["Authorization:DataProtection:Enabled"]="true",["Authorization:DataProtection:KeyRingPath"]=path,
                    ["Authorization:DataProtection:CertificatePath"]=certPath,["Authorization:DataProtection:CertificatePasswordPath"]=passPath}).Build();
                if(!AuthKeyRing.Configure(services,config))throw new Exception("Key ring fixture disabled.");
                return services.BuildServiceProvider();
            }
            string protectedValue;
            using(var first=Build(ring))
                protectedValue=first.GetRequiredService<IDataProtectionProvider>().CreateProtector("backup-fixture").Protect("synthetic-value");
            foreach(var file in Directory.GetFiles(ring))File.SetUnixFileMode(file,fileMode);
            var dbPath=Path.Combine(root,"source.db");
            var user=new User{Login="fixture-disabled",PasswordHash="fixture-hash",IsActive=false};
            DbContextOptions<AuthDbContext> Options(string path)=>new DbContextOptionsBuilder<AuthDbContext>().UseSqlite(
                new SqliteConnectionStringBuilder{DataSource=path,Pooling=false}.ConnectionString).Options;
            await using(var db=new AuthDbContext(Options(dbPath)))
            {
                await db.Database.EnsureCreatedAsync();
                db.Users.Add(user);await db.SaveChangesAsync();
                db.Set<AccountTotpFactor>().Add(new AccountTotpFactor{UserId=user.Id,FactorId=Guid.NewGuid(),
                    ProtectedSeed=protectedValue,Enabled=false,LastCounter=99});
                await db.SaveChangesAsync();
            }
            File.SetUnixFileMode(dbPath,fileMode);
            var snapshot=await AuthPrivateSnapshot.CreateAsync(dbPath,root);
            var envelope=await AuthBackupEnvelope.SealAsync(snapshot,ring,root,"fixture",key);
            if(!File.Exists(envelope)||File.GetUnixFileMode(envelope)!=fileMode)
                throw new Exception("Sealed backup not private.");
            var restored=await AuthBackupEnvelope.RestoreQuarantineAsync(envelope,root,"fixture",key);
            if(restored.ActivationAllowed||Directory.GetFiles(restored.Directory).Length!=1)
                throw new Exception("Quarantine leaked custody material or allowed activation.");
            using(var provider=Build(restored.KeyRingPath))
            await using(var db=new AuthDbContext(Options(restored.DatabasePath)))
            {
                var factor=await db.Set<AccountTotpFactor>().SingleAsync();
                if(factor.Enabled||factor.LastCounter!=99||await db.Users.AnyAsync(x=>x.IsActive)||
                    provider.GetRequiredService<IDataProtectionProvider>().CreateProtector("backup-fixture").Unprotect(factor.ProtectedSeed)!="synthetic-value")
                    throw new Exception("Restored protected data or revoked state mismatch.");
            }
            async Task Reject(string realm,byte[] candidate)
            {
                var before=Directory.GetDirectories(root,"auth-quarantine-*").Length;
                var denied=false;
                try{await AuthBackupEnvelope.RestoreQuarantineAsync(envelope,root,realm,candidate);}
                catch(CryptographicException){denied=true;}
                if(!denied||Directory.GetDirectories(root,"auth-quarantine-*").Length!=before)
                    throw new Exception("Unauthenticated restore created output.");
            }
            // Authority is independent of backup encryption and Data Protection wrapping certificate.
            using var authority=RSA.Create(2048);
            using var verifier=RSA.Create();verifier.ImportSubjectPublicKeyInfo(authority.ExportSubjectPublicKeyInfo(),out _);
            AuthRecoveryCheckpoint.Evidence Sign(string path,long generation)
            {
                var hash=Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path)));
                var signature=authority.SignData(AuthRecoveryCheckpoint.SigningPayload("fixture",generation,hash),
                    HashAlgorithmName.SHA256,RSASignaturePadding.Pss);
                return new("fixture",generation,hash,Convert.ToBase64String(signature));
            }
            var old=Sign(envelope,1);
            var newer=await AuthBackupEnvelope.SealAsync(snapshot,ring,root,"fixture",key);
            var current=Sign(newer,2);
            async Task RejectCheckpoint(string path,AuthRecoveryCheckpoint.Evidence evidence,long generation,RSA publicKey)
            {
                var before=Directory.GetDirectories(root,"auth-quarantine-*").Length;
                var denied=false;
                try{await AuthBackupEnvelope.RestoreCheckpointedQuarantineAsync(path,root,"fixture",key,evidence,generation,publicKey);}
                catch(InvalidOperationException e) when(e.Message=="Recovery checkpoint rejected."){denied=true;}
                if(!denied||Directory.GetDirectories(root,"auth-quarantine-*").Length!=before)
                    throw new Exception("Stale or substituted checkpoint produced output.");
            }
            await RejectCheckpoint(envelope,old,2,verifier);
            await RejectCheckpoint(envelope,current,2,verifier);
            await RejectCheckpoint(newer,current with {Generation=3},3,verifier);
            await RejectCheckpoint(newer,current with {Realm="foreign"},2,verifier);
            using(var unrelated=RSA.Create(2048))await RejectCheckpoint(newer,current,2,unrelated);
            var checkpointed=await AuthBackupEnvelope.RestoreCheckpointedQuarantineAsync(newer,root,"fixture",key,current,2,verifier);
            if(checkpointed.ActivationAllowed)throw new Exception("Checkpoint authorized activation.");
            await Reject("fixture",wrong);await Reject("other-realm",key);
            var bytes=File.ReadAllBytes(envelope);bytes[^1]^=1;File.WriteAllBytes(envelope,bytes);
            await Reject("fixture",key);
            Console.WriteLine("Auth encrypted backup smoke passed (AES-GCM, realm binding, private quarantine, restored encrypted factor and disabled state, wrong key/tamper denial)");
        }
        finally{CryptographicOperations.ZeroMemory(key);CryptographicOperations.ZeroMemory(wrong);Directory.Delete(root,true);}
    }
}
