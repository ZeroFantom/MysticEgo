using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Server.Kestrel.Https;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Api.Auth;

internal static class WorkloadCertificateHttpSmoke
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

    public static async Task RunProvider(DbContextOptions<AuthDbContext> options,JwtOptions jwt,string directory)
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        const string audience=WorkloadTrust.CertificatePilotAudience,scope=WorkloadTrust.CertificatePilotScope;
        var now=DateTimeOffset.UtcNow;
        using var rootKey=RSA.Create(2048);using var serverKey=RSA.Create(2048);using var clientKey=RSA.Create(2048);
        using var otherKey=RSA.Create(2048);using var proofKey=RSA.Create(2048);using var rotatedKey=RSA.Create(2048);
        using var root=Root(rootKey,now);
        using var server=Leaf(serverKey,root,"fixture-server","1.3.6.1.5.5.7.3.1",now);
        using var clientCert=Leaf(clientKey,root,"fixture-client","1.3.6.1.5.5.7.3.2",now);
        using var otherCert=Leaf(otherKey,root,"fixture-other","1.3.6.1.5.5.7.3.2",now);
        var keyPath=Path.Combine(directory,"certificate-pilot-proof.pub.pem");
        File.WriteAllText(keyPath,proofKey.ExportSubjectPublicKeyInfoPem());
        var rotatedPath=Path.Combine(directory,"certificate-pilot-rotated.pub.pem");
        File.WriteAllText(rotatedPath,rotatedKey.ExportSubjectPublicKeyInfoPem());
        var id=Guid.NewGuid();
        WorkloadGrant Grant(string target,string permission)=>new(){IdentityId=id,PublicKeyPath=keyPath,
            Audience=target,Scopes=[permission],KeyRevision=1,ClientCertificateSha256=WorkloadCertificateBinding.Thumbprint(clientCert)};
        var unsupportedRejected=false;
        try{_=new WorkloadTrust(jwt,[Grant("mysticego.service.diagnostics","diagnostics.write")]);}
        catch(InvalidOperationException){unsupportedRejected=true;}
        Require(unsupportedRejected,"Certificate binding enabled on unsupported workload audience");
        var trust=new WorkloadTrust(jwt,[Grant(audience,scope)]);
        await using(var db=new AuthDbContext(options))
        {
            db.ManagedIdentities.Add(new ManagedIdentity{Id=id,Name="certificate-fixture",Kind="local",SecretHash="not-used"});
            await db.SaveChangesAsync();
            await trust.ApplyKeyRevisionsAsync(db,default);
        }
        WorkloadProof Proof(RSA? signer=null)
        {
            var proof=new WorkloadProof(id,Guid.NewGuid(),DateTimeOffset.UtcNow.ToUnixTimeSeconds(),audience,scope,"");
            return proof with{Signature=Convert.ToBase64String((signer??proofKey).SignData(WorkloadTrust.SigningInput(jwt.Issuer,proof),
                HashAlgorithmName.SHA256,RSASignaturePadding.Pss))};
        }
        var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
        builder.WebHost.ConfigureKestrel(k=>k.Listen(IPAddress.Loopback,0,listen=>listen.UseHttps(https=>
        {
            https.ServerCertificate=server;
            https.ClientCertificateMode=ClientCertificateMode.AllowCertificate;
            https.ClientCertificateValidation=(cert,_,_)=>ChainValid(cert,root,"1.3.6.1.5.5.7.3.2");
        })));
        builder.Services.AddScoped(_=>new AuthDbContext(options));
        builder.Services.AddRateLimiter(o=>o.AddFixedWindowLimiter("auth-sensitive",x=>{
            x.PermitLimit=50;x.Window=TimeSpan.FromMinutes(1);x.QueueLimit=0;}));
        await using var app=builder.Build();
        app.UseRouting();app.UseRateLimiter();
        WorkloadTokenApi.Map(app,trust);
        // Resource-side probe uses actual Kestrel TLS certificate, not a forwarded header.
        // Orchestra MVC controller has its own separate regression fixture.
        app.MapGet("/fixture/resource",async (HttpContext context,AuthDbContext db,CancellationToken ct)=>
        {
            if(!AuthenticationHeaderValue.TryParse(context.Request.Headers.Authorization.ToString(),out var bearer)||
                bearer.Scheme!="Bearer"||bearer.Parameter is not { } token||
                !context.Request.IsHttps||!WorkloadCertificateBinding.Matches(token,context.Connection.ClientCertificate,true))
                return (IResult)Results.Unauthorized();
            return await trust.IsActiveAsync(db,token,audience,scope,ct,allowCertificateBound:true)?
                Results.NoContent():Results.Unauthorized();
        });
        await app.StartAsync();
        HttpClient Client(X509Certificate2? cert)
        {
            var handler=new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false,UseCookies=false,
                ClientCertificateOptions=ClientCertificateOption.Manual};
            if(cert is not null)handler.ClientCertificates.Add(cert);
            handler.ServerCertificateCustomValidationCallback=(_,presented,_,errors)=>
                presented is not null&&(errors&~SslPolicyErrors.RemoteCertificateChainErrors)==SslPolicyErrors.None&&
                ChainValid(presented,root,"1.3.6.1.5.5.7.3.1");
            return new HttpClient(handler){BaseAddress=new Uri(app.Urls.Single()),Timeout=TimeSpan.FromSeconds(10)};
        }
        using var good=Client(clientCert);using var wrong=Client(otherCert);using var absent=Client(null);
        const string route="/api/auth/workloads/token";
        using(var response=await absent.PostAsJsonAsync(route,Proof()))
            Require(response.StatusCode==HttpStatusCode.Unauthorized,"Missing TLS certificate issued workload token");
        using(var response=await wrong.PostAsJsonAsync(route,Proof()))
            Require(response.StatusCode==HttpStatusCode.Unauthorized,"Wrong trusted TLS certificate issued workload token");
        WorkloadAccess token;
        using(var response=await good.PostAsJsonAsync(route,Proof()))
        {
            Require(response.StatusCode==HttpStatusCode.OK,"Trusted TLS certificate exchange failed");
            token=await response.Content.ReadFromJsonAsync<WorkloadAccess>()??throw new Exception("Missing bound token");
        }
        async Task<HttpStatusCode> Resource(HttpClient client,bool forwarded=false)
        {
            using var request=new HttpRequestMessage(HttpMethod.Get,"/fixture/resource");
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token.AccessToken);
            if(forwarded)request.Headers.TryAddWithoutValidation("X-Client-Cert",Convert.ToBase64String(clientCert.RawData));
            using var response=await client.SendAsync(request);
            return response.StatusCode;
        }
        Require(await Resource(good)==HttpStatusCode.NoContent&&await Resource(wrong)==HttpStatusCode.Unauthorized&&
            await Resource(absent,true)==HttpStatusCode.Unauthorized,"Resource certificate binding failed");
        await using(var db=new AuthDbContext(options))
            {
            var saved=await db.Set<WorkloadKeyState>().AsNoTracking().SingleAsync(x=>x.IdentityId==id);
            Require(saved.ClientCertificateSha256==WorkloadCertificateBinding.Thumbprint(clientCert),"Certificate pin not persisted");
        }
        WorkloadTrust Revision(long rev,string path,string? pin,bool revoked=false)=>new(jwt,[new WorkloadGrant{
            IdentityId=id,PublicKeyPath=path,Audience=audience,Scopes=[scope],KeyRevision=rev,
            ClientCertificateSha256=pin,KeyRevoked=revoked}]);
        async Task Apply(WorkloadTrust revision)
        {
            await using var db=new AuthDbContext(options);
            await revision.ApplyKeyRevisionsAsync(db,default);
        }
        async Task Conflict(WorkloadTrust revision)
        {
            try{await Apply(revision);}
            catch(InvalidOperationException){return;}
            throw new Exception("Certificate revision conflict accepted");
        }
        var oldPin=WorkloadCertificateBinding.Thumbprint(clientCert);
        var newPin=WorkloadCertificateBinding.Thumbprint(otherCert);
        var staleUnbound=Revision(1,keyPath,null);
        var changedSameRevision=Revision(1,keyPath,newPin);
        await Conflict(staleUnbound);
        await Conflict(changedSameRevision);
        await Conflict(Revision(2,rotatedPath,null));
        await Conflict(Revision(2,keyPath,newPin,true));
        async Task<WorkloadAccess?> Exchange(WorkloadTrust revision,WorkloadProof proof,X509Certificate2? cert)
        {
            await using var db=new AuthDbContext(options);
            return await revision.ExchangeAsync(db,proof,DateTimeOffset.UtcNow,default,cert);
        }
        Require(await Exchange(staleUnbound,Proof(),null)==null&&
            await Exchange(changedSameRevision,Proof(),otherCert)==null,"Stale replica issued token with wrong pin");
        var rotated=Revision(2,rotatedPath,newPin);
        await Apply(rotated);await Apply(rotated);
        Require(await Resource(good)==HttpStatusCode.Unauthorized,"Old token survived certificate rotation");
        Require(await Exchange(trust,Proof(),clientCert)==null&&
            await Exchange(rotated,Proof(rotatedKey),clientCert)==null&&
            await Exchange(rotated,Proof(),otherCert)==null,"Old proof key or certificate survived rotation");
        var replacement=await Exchange(rotated,Proof(rotatedKey),otherCert)??throw new Exception("Rotated certificate denied");
        async Task<bool> Active(WorkloadTrust revision,string accessToken)
        {
            await using var db=new AuthDbContext(options);
            return await revision.IsActiveAsync(db,accessToken,audience,scope,default,allowCertificateBound:true);
        }
        Require(await Active(rotated,replacement.AccessToken)&&!await Active(trust,token.AccessToken),
            "Rotation was not visible to all revisions");
        await Conflict(Revision(3,rotatedPath,oldPin,true));
        var revoked=Revision(3,rotatedPath,newPin,true);
        await Apply(revoked);await Apply(revoked);
        Require(!await Active(rotated,replacement.AccessToken)&&
            await Exchange(rotated,Proof(rotatedKey),otherCert)==null,"Revoked certificate revision retained access");
        await app.StopAsync();
        Console.WriteLine("Workload certificate HTTP smoke passed (real Kestrel TLS, fixture CA, bound issuance, resource proof, revocation)");
    }
}
