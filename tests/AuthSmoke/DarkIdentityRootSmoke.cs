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
        var factorId=Guid.NewGuid();
        var digest=Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("synthetic-recovery-operation"))).ToLowerInvariant();
        var foreignDigest=new string('b',64);
        await using(var db=new AuthDbContext(options))
        {
            db.Set<AccountTotpFactor>().Add(new AccountTotpFactor{UserId=owner.Id,FactorId=factorId,Enabled=false});
            await db.SaveChangesAsync();
        }
        async Task<DarkIdentityRootChallengeLedger.Ticket?> Begin(string kind,string? operation=null,string context=realm,Guid? account=null,Guid? factor=null)
        {
            await using var db=new AuthDbContext(options);
            return await new DarkIdentityRootChallengeLedger(db,context).BeginAsync(account??owner.Id,factor??factorId,kind,operation??digest,now,default);
        }
        async Task<bool> Complete(DarkIdentityRootChallengeLedger.Ticket ticket,string kind,string signature,
            string? operation=null,string context=realm,Guid? account=null,Guid? factor=null)
        {
            await using var db=new AuthDbContext(options);
            return await new DarkIdentityRootChallengeLedger(db,context).VerifyAndConsumeAsync(account??owner.Id,
                factor??factorId,ticket.Id,kind,operation??digest,signature,now,default);
        }
        string Sign(DarkIdentityRootChallengeLedger.Ticket ticket,ECDsa key)
            =>Convert.ToBase64String(key.SignData(Convert.FromBase64String(ticket.PayloadBase64),
                HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
        Require(await Begin("darkring")==null&&await Begin("mobile",context:"foreign")==null&&
            await Begin("mobile",account:other.Id)==null&&await Begin("mobile",factor:Guid.NewGuid())==null,
            "Unsupported root context created a challenge");
        var ticket=await Begin("mobile")??throw new Exception("Root challenge missing");
        var signature=Sign(ticket,mobile);
        Require(await Begin("darkcard")==null,"Root challenge reset by switching key");
        Require(!await Complete(ticket,"mobile",signature,operation:foreignDigest)&&
            !await Complete(ticket,"mobile",signature,context:"foreign")&&
            !await Complete(ticket,"mobile",signature,account:other.Id)&&
            !await Complete(ticket,"mobile",signature,factor:Guid.NewGuid()),"Root proof transferred between operations");
        Require(!await Complete(ticket,"mobile",Sign(ticket,candidate)),"Candidate signed root challenge");
        Require(!await Complete(ticket,"mobile",Sign(ticket,card)),"Wrong root signed challenge");
        for(var i=0;i<3;i++)Require(!await Complete(ticket,"mobile","invalid"),"Invalid proof accepted");
        Require(!await Complete(ticket,"mobile",signature)&&await Begin("mobile")==null,"Root attempt window reset");
        now=now.AddMinutes(6);
        Require(!await Complete(ticket,"mobile",signature),"Expired proof accepted");
        var cardTicket=await Begin("darkcard")??throw new Exception("Independent card challenge missing");
        var cardSignature=Sign(cardTicket,card);
        var proofs=await Task.WhenAll(Complete(cardTicket,"darkcard",cardSignature),Complete(cardTicket,"darkcard",cardSignature));
        Require(proofs.Count(x=>x)==1,"Root proof was not consumed exactly once");
        Require(!await Complete(cardTicket,"darkcard",cardSignature),"Consumed root proof replayed");
        now=now.AddMinutes(6);
        var revoked=await Begin("mobile")??throw new Exception("Revocation fixture missing");
        await using(var db=new AuthDbContext(options))
            await db.Set<DarkIdentityRootKey>().Where(x=>x.UserId==owner.Id&&x.Kind=="mobile")
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,now.UtcDateTime));
        Require(!await Complete(revoked,"mobile",Sign(revoked,mobile)),"Revoked root proof accepted");
        now=now.AddMinutes(6);
        Require(await Begin("mobile")==null,"Revoked root created new challenge");
        var stale=await Begin("darkcard")??throw new Exception("Factor replacement fixture missing");
        var replacementFactorId=Guid.NewGuid();
        await using(var db=new AuthDbContext(options))
        {
            await db.Set<AccountTotpFactor>().Where(x=>x.UserId==owner.Id)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.FactorId,replacementFactorId));
        }
        Require(!await Complete(stale,"darkcard",Sign(stale,card)),"Old factor proof accepted after replacement");
        await using(var db=new AuthDbContext(options))
        {
            Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==owner.Id)&&
                await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==owner.Id&&!x.Enabled),
                "Diagnostic root proof issued session or enabled factor");
        }
        Console.WriteLine("DarkIdentity root challenge smoke passed (operation binding, independent Card, replay, attempts and revocation)");
        // Mobile was revoked above. The surviving Card can authorize replacement, but
        // neither an unrelated key nor an old signed request can change the root pair.
        DarkIdentityProof.CanonicalKey(Pub(mobile),out var oldMobile);
        DarkIdentityProof.CanonicalKey(Pub(card),out var oldCard);
        DarkIdentityProof.CanonicalKey(Pub(unused),out var newMobile);
        var replacementChange=new DarkIdentityRootLifecycle.Change(Guid.NewGuid(),owner.Id,realm,"replace","mobile",
            grant.Id,oldMobile,true,grant.Id,oldCard,Pub(unused),now.ToUnixTimeSeconds(),now.ToUnixTimeSeconds()+120);
        string ApproveChange(DarkIdentityRootLifecycle.Change x,RSA? key=null)
            =>Convert.ToBase64String((key??signer).SignData(DarkIdentityRootLifecycle.Payload(x),HashAlgorithmName.SHA256,RSASignaturePadding.Pss));
        string ProveChange(DarkIdentityRootLifecycle.Change x,string role,ECDsa key)
            =>Convert.ToBase64String(key.SignData(DarkIdentityRootLifecycle.Proof(x,role),HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
        async Task<bool> Apply(DarkIdentityRootLifecycle.Change x,string approval,string survivor,string? replacementProof)
        {
            using var pinned=RSA.Create();pinned.ImportSubjectPublicKeyInfo(pinnedBytes,out _);
            await using var db=new AuthDbContext(options);
            return await new DarkIdentityRootLifecycle(db,pinned,realm).ApplyAsync(x,approval,survivor,replacementProof,now,default);
        }
        var approved=ApproveChange(replacementChange);
        var survived=ProveChange(replacementChange,"surviving-root",card);
        var possessed=ProveChange(replacementChange,"replacement-root",unused);
        Require(!await Apply(replacementChange,ApproveChange(replacementChange,foreign),survived,possessed),"Foreign approver authorized root change");
        Require(!await Apply(replacementChange,approved,ProveChange(replacementChange,"surviving-root",candidate),possessed),"Candidate authorized root change");
        Require(!await Apply(replacementChange,approved,survived,null),"Replacement without possession accepted");
        Require(!await Apply(replacementChange with{TargetRevoked=false},approved,survived,possessed),"Revocation state not signed");
        await using(var db=new AuthDbContext(options))
        {
            db.RefreshTokens.AddRange(new RefreshToken{UserId=owner.Id,SessionId=Guid.NewGuid(),Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)},
                new RefreshToken{UserId=other.Id,SessionId=Guid.NewGuid(),Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)});
            await db.SaveChangesAsync();
        }
        var changes=await Task.WhenAll(Apply(replacementChange,approved,survived,possessed),Apply(replacementChange,approved,survived,possessed));
        Require(changes.Count(x=>x)==1,"Concurrent root replacement was not exactly once");
        Require(!await Apply(replacementChange,approved,survived,possessed),"Root replacement replay accepted");
        await using(var db=new AuthDbContext(options))
        {
            var updated=await db.Set<DarkIdentityRootKey>().SingleAsync(x=>x.UserId==owner.Id&&x.Kind=="mobile");
            Require(updated.Fingerprint==newMobile&&updated.ProvisioningId==replacementChange.Id&&updated.RevokedUtc==null,"Replacement root not committed");
            Require(await db.Set<DarkIdentityRootHistory>().AnyAsync(x=>x.Fingerprint==oldMobile)&&
                await db.Set<DarkIdentityRootHistory>().AnyAsync(x=>x.Fingerprint==newMobile),"Root fingerprint history missing");
            Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==owner.Id)&&await db.RefreshTokens.AnyAsync(x=>x.UserId==other.Id),"Root replacement revoked wrong sessions");
            Require(await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==owner.Id&&!x.Enabled),"Root replacement changed MFA");
        }
        var reuse=replacementChange with{Id=Guid.NewGuid(),TargetGeneration=replacementChange.Id,
            TargetFingerprint=newMobile,TargetRevoked=false,ReplacementPublicKey=Pub(mobile)};
        Require(!await Apply(reuse,ApproveChange(reuse),ProveChange(reuse,"surviving-root",card),ProveChange(reuse,"replacement-root",mobile)),"Historical root reused");
        var revoke=new DarkIdentityRootLifecycle.Change(Guid.NewGuid(),owner.Id,realm,"revoke","darkcard",grant.Id,oldCard,false,
            replacementChange.Id,newMobile,null,now.ToUnixTimeSeconds(),now.ToUnixTimeSeconds()+120);
        var revokeApproval=ApproveChange(revoke);var revokeProof=ProveChange(revoke,"surviving-root",unused);
        Require(await Apply(revoke,revokeApproval,revokeProof,null),"Surviving Mobile could not revoke Card");
        Require(!await Apply(revoke,revokeApproval,revokeProof,null),"Root revocation replay accepted");
        var finalRoot=new DarkIdentityRootLifecycle.Change(Guid.NewGuid(),owner.Id,realm,"revoke","mobile",replacementChange.Id,newMobile,false,
            grant.Id,oldCard,null,now.ToUnixTimeSeconds(),now.ToUnixTimeSeconds()+120);
        Require(!await Apply(finalRoot,ApproveChange(finalRoot),ProveChange(finalRoot,"surviving-root",card),null),"Revoked Card removed final active root");
        now=now.AddMinutes(6);
        Require(await Begin("mobile",factor:replacementFactorId)!=null,"Surviving Mobile cannot create challenge");
        now=now.AddMinutes(6);
        Require(await Begin("darkcard",factor:replacementFactorId)==null,"Revoked Card issued new challenge");
        Console.WriteLine("DarkIdentity root lifecycle smoke passed (signed replacement, history, concurrent changes, session revocation and last root protection)");
        now=now.AddMinutes(6);
        var protection=new Microsoft.AspNetCore.DataProtection.EphemeralDataProtectionProvider();
        async Task<DarkIdentityMfaRecoveryLedger.Setup?> Prepare(string kind="mobile")
        {
            await using var db=new AuthDbContext(options);
            return await new DarkIdentityMfaRecoveryLedger(db,protection,realm)
                .BeginAsync(owner.Id,replacementFactorId,kind,now,default);
        }
        async Task<bool> Recover(DarkIdentityMfaRecoveryLedger.Setup setup,string signature,string code,Guid? newId=null)
        {
            await using var db=new AuthDbContext(options);
            return await new DarkIdentityMfaRecoveryLedger(db,protection,realm).CompleteAsync(owner.Id,
                replacementFactorId,setup.ChallengeId,newId??setup.NewFactorId,"mobile",signature,code,now,default);
        }
        string RecoverySign(DarkIdentityMfaRecoveryLedger.Setup setup,ECDsa key)
            =>Convert.ToBase64String(key.SignData(Convert.FromBase64String(setup.PayloadBase64),
                HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
        string RecoveryCode(DarkIdentityMfaRecoveryLedger.Setup setup)
            =>Totp.Compute(Convert.FromBase64String(setup.SecretBase64),now.ToUnixTimeSeconds()/30)
                .ToString("D6",System.Globalization.CultureInfo.InvariantCulture);
        Require(await Prepare("darkcard")==null,"Revoked Card prepared MFA recovery");
        var recovery=await Prepare()??throw new Exception("Recovery setup missing");
        Require(await Prepare()==null,"Recovery window was replaced");
        var rootSignature=RecoverySign(recovery,unused);
        var setupCode=RecoveryCode(recovery);
        Require(!await Recover(recovery,rootSignature,setupCode,Guid.NewGuid()),"Replacement factor substituted");
        Require(!await Recover(recovery,RecoverySign(recovery,candidate),setupCode),"Candidate recovered MFA");
        Require(!await Recover(recovery,rootSignature,"invalid"),"Invalid replacement code accepted");
        await using(var db=new AuthDbContext(options))
        {
            var pending=await db.Set<DarkIdentityMfaRecovery>().SingleAsync(x=>x.UserId==owner.Id);
            Require(pending.ProtectedSeed!=recovery.SecretBase64&&pending.NewFactorId==recovery.NewFactorId,"Pending recovery stored raw seed");
            Require(await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==owner.Id&&x.FactorId==replacementFactorId&&!x.Enabled),"Failed recovery changed factor");
            db.RefreshTokens.Add(new RefreshToken{UserId=owner.Id,SessionId=Guid.NewGuid(),Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)});
            await db.SaveChangesAsync();
        }
        var recoveryResults=await Task.WhenAll(Recover(recovery,rootSignature,setupCode),Recover(recovery,rootSignature,setupCode));
        Require(recoveryResults.Count(x=>x)==1,"MFA recovery did not commit exactly once");
        Require(!await Recover(recovery,rootSignature,setupCode),"Recovery replay accepted");
        await using(var db=new AuthDbContext(options))
        {
            var active=await db.Set<AccountTotpFactor>().SingleAsync(x=>x.UserId==owner.Id);
            Require(active.Enabled&&active.FactorId==recovery.NewFactorId&&
                active.ProtectedSeed!=recovery.SecretBase64,"Confirmed factor not installed");
            Require(!await db.Set<DarkIdentityMfaRecovery>().AnyAsync(x=>x.UserId==owner.Id)&&
                !await db.RefreshTokens.AnyAsync(x=>x.UserId==owner.Id)&&
                await db.RefreshTokens.AnyAsync(x=>x.UserId==other.Id),"Recovery cleanup or session isolation failed");
            var ledger=new TotpFactorLedger(db,protection,realm);
            Require(!await ledger.VerifyAndConsumeAsync(owner.Id,setupCode,now,default),"Recovery setup code replay accepted");
            var next=now.AddSeconds(60);
            var nextCode=Totp.Compute(Convert.FromBase64String(recovery.SecretBase64),next.ToUnixTimeSeconds()/30)
                .ToString("D6",System.Globalization.CultureInfo.InvariantCulture);
            Require(await ledger.VerifyAndConsumeAsync(owner.Id,nextCode,next,default),"New factor failed subsequent TOTP");
        }
        Console.WriteLine("DarkIdentity MFA recovery smoke passed (root proof, confirmed factor, atomic replacement and replay)");


    }
}
