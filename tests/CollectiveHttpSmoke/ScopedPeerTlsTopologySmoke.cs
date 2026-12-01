using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Api.Auth;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Server.Kestrel.Https;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using MysticEgo.Api.Orchestra;
using MysticEgo.Api.Orchestra.Controllers;
using MysticEgo.Distributed;

internal static class ScopedPeerTlsTopologySmoke
{
    private static X509Certificate2 Root(RSA key,DateTimeOffset now)
    {
        var request=new CertificateRequest("CN=workload-fixture-ca",key,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(true,false,0,true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.KeyCertSign|X509KeyUsageFlags.CrlSign,true));
        return request.CreateSelfSigned(now.AddMinutes(-5),now.AddHours(1));
    }

    private static X509Certificate2 Leaf(RSA key,X509Certificate2 root,string name,string purpose,DateTimeOffset now)
    {
        var request=new CertificateRequest("CN="+name,key,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false,false,0,true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature|X509KeyUsageFlags.KeyEncipherment,true));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection{new Oid(purpose)},true));
        if(purpose=="1.3.6.1.5.5.7.3.1")
        {
            var san=new SubjectAlternativeNameBuilder();san.AddIpAddress(IPAddress.Loopback);
            request.CertificateExtensions.Add(san.Build());
        }
        using var signed=request.Create(root,now.AddMinutes(-1),now.AddMinutes(15),RandomNumberGenerator.GetBytes(16));
        return signed.CopyWithPrivateKey(key);
    }

    private static bool ChainValid(X509Certificate2 cert,X509Certificate2 root,string purpose)
    {
        using var chain=new X509Chain();
        chain.ChainPolicy.TrustMode=X509ChainTrustMode.CustomRootTrust;
        chain.ChainPolicy.CustomTrustStore.Add(root);
        chain.ChainPolicy.ApplicationPolicy.Add(new Oid(purpose));
        // Disposable offline CA has no CRL/OCSP. Production must not inherit this fixture policy.
        chain.ChainPolicy.RevocationMode=X509RevocationMode.NoCheck;
        chain.ChainPolicy.DisableCertificateDownloads=true;
        return chain.Build(cert);
    }


    private static void ConfigureServer(WebApplicationBuilder builder,X509Certificate2 server,X509Certificate2 root)
    {
        builder.WebHost.ConfigureKestrel(k=>k.Listen(IPAddress.Loopback,0,listen=>listen.UseHttps(https=>
        {
            https.ServerCertificate=server;
            https.ClientCertificateMode=ClientCertificateMode.AllowCertificate;
            https.ClientCertificateValidation=(cert,_,_)=>ChainValid(cert,root,"1.3.6.1.5.5.7.3.2");
        })));
    }

    private static void FixtureTrust(HttpClientHandler handler,X509Certificate2 root)
    {
        // Only this test's private CA; retain endpoint name checks.
        handler.ServerCertificateCustomValidationCallback=(_,presented,_,errors)=>
            presented is not null&&(errors&~SslPolicyErrors.RemoteCertificateChainErrors)==SslPolicyErrors.None&&
            ChainValid(presented,root,"1.3.6.1.5.5.7.3.1");
    }

    public static async Task Run()
    {
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        var dir=Directory.CreateTempSubdirectory("scoped-peer-tls-");
        try
        {
            var now=DateTimeOffset.UtcNow;
            using var caKey=RSA.Create(2048);using var serverKey=RSA.Create(2048);
            using var localTls=RSA.Create(2048);using var globalTls=RSA.Create(2048);
            using var localProof=RSA.Create(2048);using var globalProof=RSA.Create(2048);
            using var issuer=RSA.Create(2048);
            using var ca=Root(caKey,now);
            using var server=Leaf(serverKey,ca,"fixture-server","1.3.6.1.5.5.7.3.1",now);
            using var localCert=Leaf(localTls,ca,"fixture-local","1.3.6.1.5.5.7.3.2",now);
            using var globalCert=Leaf(globalTls,ca,"fixture-global","1.3.6.1.5.5.7.3.2",now);
            string Write(string filename,string value)
            {
                var path=Path.Combine(dir.FullName,filename);File.WriteAllText(path,value);return path;
            }
            var issuerPub=Write("issuer.pub.pem",issuer.ExportSubjectPublicKeyInfoPem());
            var issuerPrivate=Write("issuer.private.pem",issuer.ExportPkcs8PrivateKeyPem());
            var jwt=new JwtOptions{Issuer="fixture-topology",Audience="fixture-account",EnableKeyRing=true,
                PublicKeyPath=issuerPub,PrivateKeyPath=issuerPrivate};
            var publicJwt=new JwtOptions{Issuer=jwt.Issuer,Audience=jwt.Audience,EnableKeyRing=true,PublicKeyPath=issuerPub};
            var org=Guid.NewGuid();var site=Guid.NewGuid();var agent=Guid.NewGuid();
            var foreignOrg=Guid.NewGuid();var foreignSite=Guid.NewGuid();var foreignAgent=Guid.NewGuid();
            WorkloadGrant Grant(Guid identity,string filename,RSA proof,X509Certificate2 cert)=>new(){
                IdentityId=identity,PublicKeyPath=Write(filename,proof.ExportSubjectPublicKeyInfoPem()),
                Audience=WorkloadTrust.CertificatePilotAudience,Scopes=[WorkloadTrust.CertificatePilotScope],
                KeyRevision=1,ClientCertificateSha256=WorkloadCertificateBinding.Thumbprint(cert)};
            var trust=new WorkloadTrust(jwt,[Grant(site,"local.pub.pem",localProof,localCert),Grant(org,"global.pub.pem",globalProof,globalCert)]);
            var dbOptions=new DbContextOptionsBuilder<AuthDbContext>()
                .UseSqlite("Data Source="+Path.Combine(dir.FullName,"auth.db")).Options;
            await using(var db=new AuthDbContext(dbOptions))
            {
                await db.Database.EnsureCreatedAsync();
                await AccountSecuritySchema.UpgradeAsync(db,default);
                db.ManagedIdentities.AddRange(new ManagedIdentity{Id=site,Name="local-fixture",Kind="local",SecretHash="not-used"},
                    new ManagedIdentity{Id=org,Name="global-fixture",Kind="global",SecretHash="not-used"});
                await db.SaveChangesAsync();
                await trust.ApplyKeyRevisionsAsync(db,default);
            }
            var authBuilder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            ConfigureServer(authBuilder,server,ca);
            authBuilder.Services.AddScoped(_=>new AuthDbContext(dbOptions));
            authBuilder.Services.AddRateLimiter(o=>o.AddFixedWindowLimiter("auth-sensitive",x=>{
                x.PermitLimit=100;x.Window=TimeSpan.FromMinutes(1);x.QueueLimit=0;}));
            await using var auth=authBuilder.Build();
            auth.UseRouting();auth.UseRateLimiter();
            WorkloadTokenApi.Map(auth,trust);
            WorkloadTokenApi.MapPeerValidation(auth,trust);
            await auth.StartAsync();
            var authOrigin=auth.Urls.Single();
            var orchestraBuilder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            ConfigureServer(orchestraBuilder,server,ca);
            orchestraBuilder.Configuration.AddInMemoryCollection(new Dictionary<string,string?>{
                ["Managed:RequireScopedPeerAdmission"]="true",["Managed:RequireCertificateBoundWorkload"]="true",
                ["Authorization:Jwt:EnableKeyRing"]="true",["Node:AuthUrl"]=authOrigin});
            var orchestraNode=new NodeOptions{DataPath=Path.Combine(dir.FullName,"orchestra.db"),NodeId=Guid.NewGuid().ToString("D")};
            orchestraBuilder.Services.AddSingleton(orchestraNode);
            orchestraBuilder.Services.AddSingleton<NodeState>();
            orchestraBuilder.Services.AddSingleton(sp=>new StationRegistry(sp.GetRequiredService<IConfiguration>(),
                orchestraNode,sp.GetRequiredService<IHttpClientFactory>()));
            orchestraBuilder.Services.AddSingleton<ManagedNetwork>();
            orchestraBuilder.Services.AddControllers().AddApplicationPart(typeof(ManagedPeerController).Assembly);
            orchestraBuilder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>
                o.TokenValidationParameters=JwtSigningKeys.ValidationParameters(publicJwt));
            orchestraBuilder.Services.AddAuthorization(o=>o.AddPolicy("node-peer",p=>p.RequireAuthenticatedUser()));
            orchestraBuilder.Services.AddHttpClient("mysticego-live-workload",c=>c.Timeout=TimeSpan.FromSeconds(3))
                .ConfigurePrimaryHttpMessageHandler(()=>
                {
                    var handler=new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false,UseCookies=false};
                    FixtureTrust(handler,ca);return handler;
                });
            ManagedNode Item(Guid id,string kind,Guid parent)=>new(id,kind,kind,parent,null,null,null,"https://fixture.invalid","test",true);
            var nodes=new[]{Item(org,"global",Guid.Empty),Item(site,"local",org),Item(agent,"agent",site),
                Item(foreignOrg,"global",Guid.Empty),Item(foreignSite,"local",foreignOrg),Item(foreignAgent,"agent",foreignSite)};
            Directory.CreateDirectory(Path.Combine(dir.FullName,"managed"));
            void SaveTopology()=>File.WriteAllText(Path.Combine(dir.FullName,"managed","nodes.json"),
                JsonSerializer.Serialize(nodes,new JsonSerializerOptions(JsonSerializerDefaults.Web)));
            SaveTopology();
            await using var orchestra=orchestraBuilder.Build();
            orchestra.UseAuthentication();orchestra.UseAuthorization();orchestra.MapControllers();
            await orchestra.StartAsync();
            var orchestraOrigin=orchestra.Urls.Single();
            ServiceProvider Peer(Guid identity,NodeKind kind,string name,RSA proof,RSA tls,X509Certificate2 cert)
            {
                var cfg=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
                    ["Node:UseScopedPeerAdmission"]="true",["Node:RequireCertificateBoundWorkload"]="true",
                    ["Authorization:Jwt:Issuer"]=jwt.Issuer,["Node:WorkloadPrivateKeyPath"]=Write(name+".proof.pem",proof.ExportPkcs8PrivateKeyPem()),
                    ["Node:WorkloadClientCertificatePath"]=Write(name+".cert.pem",cert.ExportCertificatePem()),
                    ["Node:WorkloadClientCertificateKeyPath"]=Write(name+".tls.pem",tls.ExportPkcs8PrivateKeyPem())}).Build();
                var services=new ServiceCollection();
                services.AddLogging();services.AddSingleton<IConfiguration>(cfg);
                services.AddSingleton(new NodeOptions{Kind=kind,Managed=true,IdentityId=identity.ToString("D"),
                    AuthUrl=authOrigin,OrchestraUrl=orchestraOrigin});
                ScopedPeerAdmissionClient.Register(services,cfg);
                // Keep the actual client registration, PEM loading, redirect and proxy policy.
                // Only trust the disposable fixture CA for the remote server.
                services.Configure<HttpClientFactoryOptions>("mysticego-scoped-peer",o=>o.HttpMessageHandlerBuilderActions.Add(b=>
                {
                    if(b.PrimaryHandler is not HttpClientHandler handler||handler.AllowAutoRedirect||handler.UseProxy||handler.UseCookies)
                        throw new InvalidOperationException("Unexpected peer HTTP transport policy");
                    FixtureTrust(handler,ca);
                }));
                return services.BuildServiceProvider();
            }
            await using var localProvider=Peer(site,NodeKind.Local,"local",localProof,localTls,localCert);
            await using var globalProvider=Peer(org,NodeKind.Global,"global",globalProof,globalTls,globalCert);
            var local=localProvider.GetRequiredService<ScopedPeerAdmissionClient>();
            var global=globalProvider.GetRequiredService<ScopedPeerAdmissionClient>();
            Require(await local.Allow(agent,default)&&await global.Allow(agent,default),"Real Auth-to-Orchestra peer admission failed");
            Require(!await local.Allow(foreignAgent,default)&&!await global.Allow(foreignAgent,default),"Cross-organization peer access");
            nodes[1]=nodes[1] with {Enabled=false};SaveTopology();
            Require(!await local.Allow(agent,default)&&!await global.Allow(agent,default),"Disabled ancestor admitted");
            nodes[1]=nodes[1] with {Enabled=true};SaveTopology();
            Require(await local.Allow(agent,default)&&await global.Allow(agent,default),"Restored topology denied");
            // Present the local proof on a different TLS identity. Auth must reject issuance.
            await using(var wrongProvider=Peer(site,NodeKind.Local,"wrong",localProof,globalTls,globalCert))
                Require(!await wrongProvider.GetRequiredService<ScopedPeerAdmissionClient>().Allow(agent,default),"Wrong certificate obtained token");
            // Both clients have cached credentials: live introspection must still deny a revoked revision.
            await using(var db=new AuthDbContext(dbOptions))
                await db.Set<WorkloadKeyState>().Where(x=>x.IdentityId==site).ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Revoked,true));
            Require(!await local.Allow(agent,default)&&await global.Allow(agent,default),"Revocation was not isolated or cached allow survived");
            await auth.StopAsync();
            Require(!await global.Allow(agent,default),"Cached positive admission survived Auth outage");
            await orchestra.StopAsync();
            Console.WriteLine("Scoped peer TLS topology smoke passed (real Auth, Local/Global client, Orchestra MVC, foreign topology, revocation and outage)");
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();try{dir.Delete(true);}catch{}}
    }
}
