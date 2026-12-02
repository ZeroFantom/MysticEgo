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
    internal sealed record Independent(AuthRecoveryAuthority Publisher,AuthRecoveryAuthority Attester,
        AuthRecoveryAuthority Consumer,AuthRecoveryMutationGuard Guard,Func<Guid,Task> CloseWindow,
        Func<AuthBackupEnvelope.Restored,Task> ReviewCandidate);
    public static async Task Run(Independent? independent=null,Func<string,string,string,byte[],Task>? measuredCutover=null)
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
            if(measuredCutover is not null)
            {
                await measuredCutover(dbPath,ring,root,key);
                return;
            }
            string RuntimeConnection(string path)=>new SqliteConnectionStringBuilder{
                DataSource=path,Pooling=false}.ConnectionString;
            await AuthRestoreQuarantine.RejectRuntimeAsync(RuntimeConnection(dbPath));
            var missing=Path.Combine(root,"not-created.db");
            await AuthRestoreQuarantine.RejectRuntimeAsync(RuntimeConnection(missing));
            if(File.Exists(missing))throw new Exception("Runtime quarantine preflight created a database.");
            async Task RejectActivation(string connection)
            {
                var denied=false;
                try{await AuthRestoreQuarantine.RejectRuntimeAsync(connection);}
                catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){denied=true;}
                if(!denied)throw new Exception("Quarantine admitted to Auth runtime.");
            }
            var snapshot=await AuthPrivateSnapshot.CreateAsync(dbPath,root);
            var envelope=await AuthBackupEnvelope.SealAsync(snapshot,ring,root,"fixture",key);
            if(!File.Exists(envelope)||File.GetUnixFileMode(envelope)!=fileMode)
                throw new Exception("Sealed backup not private.");
            var restored=await AuthBackupEnvelope.RestoreQuarantineAsync(envelope,root,"fixture",key);
            if(restored.ActivationAllowed||Directory.GetFiles(restored.Directory).Length!=1)
                throw new Exception("Quarantine leaked custody material or allowed activation.");
            await RejectActivation(RuntimeConnection(restored.DatabasePath));
            var renamed=Path.Combine(root,"renamed-restored.db");
            File.Copy(restored.DatabasePath,renamed);
            File.SetUnixFileMode(renamed,fileMode);
            await RejectActivation(RuntimeConnection(renamed));
            await RejectActivation(RuntimeConnection(new Uri(renamed).AbsoluteUri));
            var preflight=await AuthMigrationPreflight.InspectAsync(renamed);
            if(preflight.SchemaCompatible||preflight.TransferReady||
                !preflight.Findings.Any(x=>x.Code=="unmapped-source-table"))
                throw new Exception("Ordinary migration admitted quarantine.");
            // Invoke the actual Auth entry point. The marker must reject before any
            // runtime write window or schema initialization, even with no JWT config.
            var before=SHA256.HashData(File.ReadAllBytes(renamed));
            var startupDenied=false;
            try{await Api.Auth.Program.Main(new[]{"--Authorization:ConnectionString="+RuntimeConnection(renamed)});}
            catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){startupDenied=true;}
            if(!startupDenied||!CryptographicOperations.FixedTimeEquals(before,SHA256.HashData(File.ReadAllBytes(renamed))))
                throw new Exception("Auth startup did not reject unchanged quarantine.");
            Console.WriteLine("Auth quarantine startup guard passed: restored and renamed SQLite, file URI, ordinary migration denial, real Auth entry point.");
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
            await RejectActivation(RuntimeConnection(checkpointed.DatabasePath));
            await Reject("fixture",wrong);await Reject("other-realm",key);
            var bytes=File.ReadAllBytes(envelope);bytes[^1]^=1;File.WriteAllBytes(envelope,bytes);
            await Reject("fixture",key);
            if(independent is not null)
                await FencedRoundTrip(independent,root,dbPath,ring,key,wrong,async quarantine=>
                {
                    await RejectActivation(RuntimeConnection(quarantine.DatabasePath));
                    using var provider=Build(quarantine.KeyRingPath);
                    await using var db=new AuthDbContext(Options(quarantine.DatabasePath));
                    var factor=await db.Set<AccountTotpFactor>().SingleAsync();
                    if(factor.Enabled||factor.LastCounter!=99||await db.Users.AnyAsync(x=>x.IsActive)||
                        provider.GetRequiredService<IDataProtectionProvider>().CreateProtector("backup-fixture").Unprotect(factor.ProtectedSeed)!="synthetic-value")
                        throw new Exception("Fenced restore changed revoked state or lost protected data.");
                });
            Console.WriteLine("Auth encrypted backup smoke passed (AES-GCM, realm binding, private quarantine, restored encrypted factor and disabled state, wrong key/tamper denial)");
        }
        finally{CryptographicOperations.ZeroMemory(key);CryptographicOperations.ZeroMemory(wrong);Directory.Delete(root,true);}
    }

    private static async Task FencedRoundTrip(Independent authority,string root,string dbPath,string ring,
        byte[] key,byte[] wrong,Func<AuthBackupEnvelope.Restored,Task> inspect)
    {
        const string realm="fenced-envelope-fixture";
        void Check(bool ok,string detail){if(!ok)throw new Exception("Fenced recovery: "+detail);}
        using var signer=RSA.Create(2048);
        using var verifier=RSA.Create();
        verifier.ImportSubjectPublicKeyInfo(signer.ExportSubjectPublicKeyInfo(),out _);
        var window=Guid.NewGuid();
        Check(await authority.Guard.OpenRuntimeWindowAsync(window),"runtime startup");
        var snapshotCount=Directory.GetDirectories(root,"auth-snapshot-*").Length;
        var blocked=false;
        try{await AuthFencedCheckpointPublisher.PublishAsync(dbPath,ring,root,realm,key,1,authority.Publisher);}
        catch(InvalidOperationException ex) when(ex.Message=="Checkpoint publication denied by current authority."){blocked=true;}
        Check(blocked,"published while writer window open");
        Check(Directory.GetDirectories(root,"auth-snapshot-*").Length==snapshotCount,"plaintext temporary snapshot left after denial");
        Check((await authority.Attester.ReadAsync(realm)) is {Generation:1,EnvelopeSha256:null},"denial changed authority");
        // Exercise an actual competing SQLite writer. A database reservation alone
        // is not proof of process quiescence. Do not close the window while held.
        var encryptedCount=Directory.GetDirectories(root,"auth-sealed-*").Length;
        await using(var competing=new SqliteConnection(new SqliteConnectionStringBuilder{
            DataSource=dbPath,Mode=SqliteOpenMode.ReadWrite,Pooling=false,DefaultTimeout=1}.ConnectionString))
        {
            await competing.OpenAsync();
            await using var transaction=competing.BeginTransaction(deferred:false);
            var busy=false;
            try{await AuthFencedCheckpointPublisher.PublishAsync(dbPath,ring,root,realm,key,1,authority.Publisher);}
            catch(SqliteException ex) when(ex.SqliteErrorCode is 5 or 6){busy=true;}
            Check(busy,"publication did not reject a competing SQLite writer");
            Check(Directory.GetDirectories(root,"auth-sealed-*").Length==encryptedCount&&
                Directory.GetDirectories(root,"auth-snapshot-*").Length==snapshotCount,"writer conflict left backup output");
            Check((await authority.Attester.ReadAsync(realm)) is {Generation:1,EnvelopeSha256:null},"writer conflict changed authority");
            await transaction.RollbackAsync();
        }
        // Only the disposable connection and writers known to this fixture exist.
        // Production still requires independent process and key-ring fencing.
        await authority.CloseWindow(window);
        var published=await AuthFencedCheckpointPublisher.PublishAsync(dbPath,ring,root,realm,key,1,authority.Publisher);
        Check(published.Generation==2&&File.Exists(published.EnvelopePath),"fenced publication");
        Check(Directory.GetDirectories(root,"auth-snapshot-*").Length==snapshotCount,"plaintext temporary snapshot left after publish");
        Check((await authority.Attester.ReadAsync(realm)) is {Generation:2} state&&state.EnvelopeSha256==published.Sha256,"published digest mismatch");
        async Task<(AuthRecoveryAuthority.FreshEvidence Proof,string Challenge)> Proof()
        {
            var nonce=AuthRecoveryAuthority.NewChallenge();
            var proof=await authority.Attester.AttestAsync(realm,nonce,signer)??throw new Exception("Current attestation missing.");
            return(proof,nonce);
        }
        Task<AuthBackupEnvelope.Restored> Restore((AuthRecoveryAuthority.FreshEvidence Proof,string Challenge) proof,byte[] wrapping)
            =>AuthBackupEnvelope.RestoreSingleUseQuarantineAsync(published.EnvelopePath,root,realm,wrapping,
                authority.Consumer,proof.Proof,proof.Challenge,published.Generation,verifier);
        async Task Reject((AuthRecoveryAuthority.FreshEvidence Proof,string Challenge) proof,byte[] wrapping,bool crypto=false)
        {
            var before=Directory.GetDirectories(root,"auth-quarantine-*").Length;
            var denied=false;
            try{await Restore(proof,wrapping);}
            catch(InvalidOperationException ex) when(!crypto&&ex.Message=="Recovery checkpoint rejected."){denied=true;}
            catch(CryptographicException) when(crypto){denied=true;}
            Check(denied&&Directory.GetDirectories(root,"auth-quarantine-*").Length==before,"denied restore produced output");
        }
        var fresh=await Proof();
        var restored=await Restore(fresh,key);
        Check(!restored.ActivationAllowed,"quarantine granted activation");
        await inspect(restored);
        await Reject(fresh,key);
        var wrongKey=await Proof();
        await Reject(wrongKey,wrong,true);
        await Reject(wrongKey,key); // A failed decryption burns independently consumed proof.
        // Capture the stale proof BEFORE handoff: reservation deliberately burns
        // the current generation. Even owner abandonment must not resurrect it.
        var stale=await Proof();
        await authority.ReviewCandidate(restored);
        Check(await authority.Attester.AttestAsync(realm,AuthRecoveryAuthority.NewChallenge(),signer)==null,
            "handoff abandonment revived old checkpoint");
        await Reject(stale,key);
        var nextWindow=Guid.NewGuid();
        Check(await authority.Guard.OpenRuntimeWindowAsync(nextWindow),"next runtime startup");
        Check(await authority.Attester.AttestAsync(realm,AuthRecoveryAuthority.NewChallenge(),signer)==null,"stale artifact still attested");
        await Reject(stale,key);
        await authority.CloseWindow(nextWindow);
        Console.WriteLine("Fenced recovery round trip passed: real competing SQLite writer denial, restricted offline owner close, encrypted SQLite/key ring, independent publication CAS, one-use quarantine, failed decryption and startup invalidation.");
    }
}
