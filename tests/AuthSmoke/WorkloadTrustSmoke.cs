using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

internal static class WorkloadTrustSmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("workload-trust-");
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
        var dir=Directory.CreateTempSubdirectory("workload-keys-");
        try
        {
            using var issuer=RSA.Create(2048);using var node=RSA.Create(2048);using var other=RSA.Create(2048);
            var privatePath=Path.Combine(dir.FullName,"issuer.private.pem");
            var publicPath=Path.Combine(dir.FullName,"issuer.public.pem");
            var nodePath=Path.Combine(dir.FullName,"node.public.pem");
            File.WriteAllText(privatePath,issuer.ExportPkcs8PrivateKeyPem());
            File.WriteAllText(publicPath,issuer.ExportSubjectPublicKeyInfoPem());
            File.WriteAllText(nodePath,node.ExportSubjectPublicKeyInfoPem());
            var jwt=new JwtOptions{Issuer="workload-fixture",Audience="account-fixture",EnableKeyRing=true,
                PrivateKeyPath=privatePath,PublicKeyPath=publicPath};
            var verifier=new JwtOptions{Issuer=jwt.Issuer,Audience=jwt.Audience,EnableKeyRing=true,PublicKeyPath=publicPath};
            const string audience=WorkloadTrust.CertificatePilotAudience;
            const string scope=WorkloadTrust.CertificatePilotScope;
            var id=Guid.NewGuid();
            var trust=new WorkloadTrust(jwt,[new WorkloadGrant{IdentityId=id,PublicKeyPath=nodePath,Audience=audience,Scopes=[scope]}]);
            await using(var db=new AuthDbContext(options))
            {
                db.ManagedIdentities.Add(new ManagedIdentity{Id=id,Name="workload-fixture",Kind="agent",SecretHash="not-used"});
                await db.SaveChangesAsync();
            }
            var now=DateTimeOffset.UtcNow;
            WorkloadProof Proof(RSA? signer=null,string? target=null,string? permission=null,long? issued=null)
            {
                var proof=new WorkloadProof(id,Guid.NewGuid(),issued??now.ToUnixTimeSeconds(),target??audience,permission??scope,"");
                return proof with {Signature=Convert.ToBase64String((signer??node).SignData(
                    WorkloadTrust.SigningInput(jwt.Issuer,proof),HashAlgorithmName.SHA256,RSASignaturePadding.Pss))};
            }
            async Task<WorkloadAccess?> Exchange(WorkloadProof proof)
            {
                await using var db=new AuthDbContext(options);
                return await trust.ExchangeAsync(db,proof,now,default);
            }
            void Require(bool ok,string message){if(!ok)throw new Exception(message);}
            foreach(var bad in new[]{Proof(other),Proof(target:"mysticego.service.other"),Proof(permission:"admin.write"),
                Proof(issued:now.ToUnixTimeSeconds()-31),Proof(issued:now.ToUnixTimeSeconds()+31),
                Proof() with{IdentityId=Guid.NewGuid()},Proof() with{Signature="invalid"}})
                Require(await Exchange(bad)==null,"Invalid workload proof accepted");
            var valid=Proof();
            var issued=await Exchange(valid)??throw new Exception("Valid workload proof rejected");
            Require(WorkloadTrust.Validate(issued.AccessToken,verifier,audience,scope)==id,"Scoped workload token rejected");
            Require(WorkloadTrust.Validate(issued.AccessToken,verifier,audience,"admin.write")==null&&
                WorkloadTrust.Validate(issued.AccessToken,verifier,"mysticego.service.other",scope)==null&&
                new JwtTokenService(verifier).ValidateToken(issued.AccessToken)==null,"Workload token escaped its audience or scope");
            var account=new JwtTokenService(jwt).GenerateAccessToken(new User{Login="fixture"},["admin"]).Token;
            Require(WorkloadTrust.Validate(account,verifier,audience,scope)==null,"Account token accepted as workload");
            Require(await Exchange(valid)==null,"Workload assertion replay accepted");
            var race=Proof();
            var results=await Task.WhenAll(Exchange(race),Exchange(race));
            Require(results.Count(x=>x!=null)==1,"Concurrent workload replay must issue exactly one token");
            // Explicit registration supersedes the revision-zero compatibility grant on every replica.
            var replacement=Path.Combine(dir.FullName,"replacement.public.pem");
            File.WriteAllText(replacement,other.ExportSubjectPublicKeyInfoPem());
            WorkloadTrust Revision(long rev,string key,bool revoked=false)=>new(jwt,[new WorkloadGrant{
                IdentityId=id,PublicKeyPath=key,Audience=audience,Scopes=[scope],KeyRevision=rev,KeyRevoked=revoked}]);
            async Task Apply(WorkloadTrust revision)
            {
                await using var db=new AuthDbContext(options);
                await revision.ApplyKeyRevisionsAsync(db,default);
            }
            async Task<WorkloadAccess?> With(WorkloadTrust revision,WorkloadProof proof)
            {
                await using var db=new AuthDbContext(options);
                return await revision.ExchangeAsync(db,proof,now,default);
            }
            async Task Conflict(WorkloadTrust revision)
            {
                try{await Apply(revision);}
                catch(InvalidOperationException){return;}
                throw new Exception("Stale or conflicting workload key revision accepted");
            }
            var registered=Revision(1,nodePath);
            Require(await With(registered,Proof())==null,"Unregistered revision issued a token");
            await Apply(registered);await Apply(registered);
            Require(await Exchange(Proof())==null,"Legacy revision bypassed registration");
            async Task<bool> Active(WorkloadTrust revision,WorkloadAccess token,bool introspect=false)
            {
                await using var db=new AuthDbContext(options);
                return await revision.IsActiveAsync(db,token.AccessToken,audience,scope,default,allowCertificateBound:introspect);
            }
            Require(!await Active(registered,issued),"Unversioned token accepted by live validation");
            var registeredToken=await With(registered,Proof())??throw new Exception("Registered key denied");
            using var tlsKey=RSA.Create(2048);using var wrongTlsKey=RSA.Create(2048);
            using var cert=new CertificateRequest("CN=fixture-workload",tlsKey,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1)
                .CreateSelfSigned(now.AddMinutes(-1),now.AddMinutes(10));
            using var wrongCert=new CertificateRequest("CN=fixture-other",wrongTlsKey,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1)
                .CreateSelfSigned(now.AddMinutes(-1),now.AddMinutes(10));
            var boundTrust=new WorkloadTrust(jwt,[new WorkloadGrant{IdentityId=id,PublicKeyPath=nodePath,Audience=audience,
                Scopes=[scope],KeyRevision=1,ClientCertificateSha256=WorkloadCertificateBinding.Thumbprint(cert)}]);
            async Task<WorkloadAccess?> Bound(X509Certificate2? supplied)
            {
                await using var db=new AuthDbContext(options);
                return await boundTrust.ExchangeAsync(db,Proof(),now,default,supplied);
            }
            Require(await Bound(null)==null&&await Bound(wrongCert)==null,"Missing or foreign TLS certificate issued bound token");
            var boundToken=await Bound(cert)??throw new Exception("Bound workload issuance denied");
            Require(WorkloadCertificateBinding.Matches(boundToken.AccessToken,cert,true)&&
                !WorkloadCertificateBinding.Matches(boundToken.AccessToken,wrongCert,true)&&
                !WorkloadCertificateBinding.Matches(boundToken.AccessToken,null,false),"Certificate binding not enforced");
            Require(WorkloadTrust.Validate(boundToken.AccessToken,verifier,audience,scope)==null,"Bound token accepted by legacy validator");
            Require(!await Active(boundTrust,boundToken)&&await Active(boundTrust,boundToken,true)&&!await Active(boundTrust,registeredToken,true)&&
                !await Active(registered,boundToken,true),"Bound/unbound live trust downgrade");
            Require(await Active(registered,registeredToken),"Current key token failed live validation");
            var rotated=Revision(2,replacement);
            await Conflict(Revision(3,replacement));
            await Apply(rotated);
            Require(await With(registered,Proof())==null&&await With(rotated,Proof())==null,
                "Retired key accepted on an old or new replica");
            Require(!await Active(registered,registeredToken)&&!await Active(rotated,registeredToken),
                "Rotated key token remained live on a stale or current replica");
            var rotatedToken=await With(rotated,Proof(other))??throw new Exception("Replacement key denied");
            Require(await Active(rotated,rotatedToken),"Replacement token failed live validation");
            await Conflict(registered);
            await Conflict(Revision(2,nodePath));
            var revoked=Revision(3,replacement,true);
            await Apply(revoked);await Apply(revoked);
            Require(!await Active(rotated,rotatedToken)&&!await Active(revoked,rotatedToken),"Revoked key token remained live");
            Require(await With(rotated,Proof(other))==null&&await With(revoked,Proof(other))==null,"Revoked key issued token");
            await Conflict(Revision(4,replacement));
            // Test final whole-identity disablement independently of key revocation.
            using var recovery=RSA.Create(2048);
            var recoveryPath=Path.Combine(dir.FullName,"recovery.public.pem");
            File.WriteAllText(recoveryPath,recovery.ExportSubjectPublicKeyInfoPem());
            var recovered=Revision(4,recoveryPath);
            await Apply(recovered);
            var recoveredToken=await With(recovered,Proof(recovery))??throw new Exception("Explicit recovery with new key denied");
            Require(await Active(recovered,recoveredToken),"Recovered token failed live validation");
            await using(var db=new AuthDbContext(options))
                await db.ManagedIdentities.Where(x=>x.Id==id).ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Enabled,false));
            Require(await With(recovered,Proof(recovery))==null,"Revoked workload identity issued a token");
            Require(!await Active(recovered,recoveredToken),"Disabled identity token remained live");
            // Auth-only device validation accepts the exact signed legacy device shape,
            // never an account token, a service token or a revoked device.
            var deviceId=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
            {
                db.ManagedIdentities.Add(new ManagedIdentity{Id=deviceId,Name="live-device-fixture",Kind="agent",SecretHash="not-used"});
                await db.SaveChangesAsync();
            }
            string DeviceToken(Guid subject,string kind="agent",string use="device",
                string? target=null,bool extraRole=false,bool expired=false)
            {
                var claims=new List<System.Security.Claims.Claim>{
                    new("sub",subject.ToString("D")),
                    new(System.Security.Claims.ClaimTypes.NameIdentifier,subject.ToString("D")),
                    new(System.Security.Claims.ClaimTypes.Role,kind),
                    new("identity_kind",kind),new("token_use",use),new("identity_id",subject.ToString("D"))};
                if(extraRole)claims.Add(new("role_code","admin"));
                var time=DateTime.UtcNow;
                var jwtToken=new System.IdentityModel.Tokens.Jwt.JwtSecurityToken(jwt.Issuer,target??jwt.Audience,claims,
                    time.AddMinutes(-20),expired?time.AddMinutes(-10):time.AddMinutes(2),JwtSigningKeys.SigningKey(jwt));
                return new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().WriteToken(jwtToken);
            }
            async Task<bool> DeviceActive(string token,Guid? expected=null,string kind="agent")
            {
                await using var db=new AuthDbContext(options);
                return await DeviceTokenState.IsActiveAsync(db,verifier,token,expected??deviceId,kind,default);
            }
            var deviceToken=DeviceToken(deviceId);
            Require(await DeviceActive(deviceToken),"Live device token rejected");
            Require(!await DeviceActive(deviceToken,Guid.NewGuid()),"Device identity substitution accepted");
            Require(!await DeviceActive(deviceToken,kind:"orchestra"),"Device kind substitution accepted");
            Require(!await DeviceActive(DeviceToken(deviceId,"orchestra"),kind:"orchestra"),"Signed device kind disagreed with DB");
            Require(!await DeviceActive(DeviceToken(Guid.NewGuid())),"Foreign device token accepted");
            Require(!await DeviceActive(DeviceToken(deviceId,use:"account")),"Wrong token use accepted");
            Require(!await DeviceActive(DeviceToken(deviceId,target:jwt.Audience+"/")),"Wrong audience accepted");
            Require(!await DeviceActive(DeviceToken(deviceId,extraRole:true)),"Account privilege claim accepted");
            Require(!await DeviceActive(DeviceToken(deviceId,expired:true)),"Expired device token accepted");
            Require(!await DeviceActive(account)&&!await DeviceActive(issued.AccessToken),"Account/workload token accepted as device");
            await using(var db=new AuthDbContext(options))
                await db.ManagedIdentities.Where(x=>x.Id==deviceId).ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,false));
            Require(!await DeviceActive(deviceToken),"Revoked device token remained live");
            await WorkloadCertificateHttpSmoke.RunProvider(options,jwt,dir.FullName);
            await IdentityOperationsSmoke.RunProvider(options);
            await IdentityOperationsHttpSmoke.RunProvider(options,jwt,dir.FullName);
            Console.WriteLine("Workload trust smoke passed (proof, replay, audience/scope separation, key revisions, rotation and revocation)");
        }
        finally{try{dir.Delete(true);}catch{}}
    }
}
