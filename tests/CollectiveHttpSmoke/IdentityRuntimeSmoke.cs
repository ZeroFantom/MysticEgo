using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;
using MysticEgo.Api.Orchestra;
using MysticEgo.Api.Orchestra.Controllers;
using MysticEgo.Distributed;
using Api.Auth;
using Api.Auth.Controllers;

internal static class IdentityRuntimeSmoke
{
    private sealed class OnlyController(Type controller):ControllerFeatureProvider
    {
        protected override bool IsController(TypeInfo type)=>type.AsType()==controller;
    }
    internal static void Controllers(WebApplicationBuilder builder,Type controller)
        =>builder.Services.AddControllers().ConfigureApplicationPartManager(m=>{
            m.ApplicationParts.Clear();m.ApplicationParts.Add(new AssemblyPart(controller.Assembly));
            m.FeatureProviders.Clear();m.FeatureProviders.Add(new OnlyController(controller));
        });
    private static void Bearer(WebApplicationBuilder builder,JwtOptions verifier)
    {
        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>
            o.TokenValidationParameters=JwtSigningKeys.ValidationParameters(verifier));
        builder.Services.AddAuthorization(o=>o.AddPolicy("operator",p=>p.RequireAuthenticatedUser()
            .RequireAssertion(c=>!c.User.HasClaim("token_use","device"))));
    }
    private static string Origin(WebApplication app)=>app.Services.GetRequiredService<IServer>()
        .Features.Get<IServerAddressesFeature>()!.Addresses.Single();
    private static HttpClientHandler LocalTransport()=>new(){UseCookies=false,AllowAutoRedirect=false,UseProxy=false};

    public static async Task Run()
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        var dir=Directory.CreateTempSubdirectory("identity-runtime-");
        try
        {
            // Generated locally for this process only; never load a real environment's keys or database.
            using var issuer=RSA.Create(2048);using var workload=RSA.Create(2048);using var tls=RSA.Create(2048);
            var issuerPrivate=Path.Combine(dir.FullName,"issuer.private.pem");
            var issuerPublic=Path.Combine(dir.FullName,"issuer.public.pem");
            var workloadPrivate=Path.Combine(dir.FullName,"workload.private.pem");
            var workloadPublic=Path.Combine(dir.FullName,"workload.public.pem");
            File.WriteAllText(issuerPrivate,issuer.ExportPkcs8PrivateKeyPem());
            File.WriteAllText(issuerPublic,issuer.ExportSubjectPublicKeyInfoPem());
            File.WriteAllText(workloadPrivate,workload.ExportPkcs8PrivateKeyPem());
            File.WriteAllText(workloadPublic,workload.ExportSubjectPublicKeyInfoPem());
            var jwt=new JwtOptions{Issuer="identity-runtime-fixture",Audience="identity-runtime-accounts",EnableKeyRing=true,
                PrivateKeyPath=issuerPrivate,PublicKeyPath=issuerPublic};
            var verifier=new JwtOptions{Issuer=jwt.Issuer,Audience=jwt.Audience,EnableKeyRing=true,PublicKeyPath=issuerPublic};
            var options=new DbContextOptionsBuilder<AuthDbContext>()
                .UseSqlite("Data Source="+Path.Combine(dir.FullName,"auth.db")).Options;
            var owner=new User{Login="runtime-owner"};var other=new User{Login="runtime-other"};
            var ownerSession=Guid.NewGuid();var otherSession=Guid.NewGuid();var identity=Guid.NewGuid();
            var trust=new WorkloadTrust(jwt,[new WorkloadGrant{IdentityId=identity,PublicKeyPath=workloadPublic,KeyRevision=1,
                Audience=IdentityOperationsPilotApi.Audience,Scopes=[IdentityOperationsPilotApi.Scope]}]);
            var now=DateTime.UtcNow;
            await using(var db=new AuthDbContext(options))
            {
                await db.Database.EnsureCreatedAsync();
                await AccountSecuritySchema.UpgradeAsync(db,default);
                db.Users.AddRange(owner,other);
                db.RefreshTokens.AddRange(new RefreshToken{UserId=owner.Id,SessionId=ownerSession,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.AddDays(1)},
                    new RefreshToken{UserId=other.Id,SessionId=otherSession,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.AddDays(1)});
                db.ManagedIdentities.Add(new ManagedIdentity{Id=identity,Name="runtime-operations",Kind="agent",SecretHash="not-used"});
                db.Set<IdentityMetricHour>().Add(new IdentityMetricHour{HourUtc=IdentityObservabilityLedger.Hour(now).AddHours(-1),
                    Outcome="completed",ErrorCode="",DurationBand="under-1s",Count=3});
                await db.SaveChangesAsync();
                await trust.ApplyKeyRevisionsAsync(db,default);
                Require(await new KycLifecycleLedger(db).StartAsync(owner.Id,0,now,default)!=null,"Fixture lifecycle failed");
            }
            var tokens=new JwtTokenService(jwt);
            var ownerToken=tokens.GenerateAccessToken(owner,["system.developer"],sessionId:ownerSession).Token;
            var otherToken=tokens.GenerateAccessToken(other,["system.developer"],sessionId:otherSession).Token;

            // Real Auth endpoints, real signature verification, SQLite session/workload state.
            var authBuilder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            authBuilder.Configuration.Sources.Clear();
            authBuilder.Configuration.AddInMemoryCollection(new Dictionary<string,string?>{
                ["Authorization:IdentityOperationsPilot:Enabled"]="true",
                ["Authorization:KycStatusPilot:Enabled"]="true",["Authorization:KycStatusPilot:Accounts:0"]=owner.Id.ToString(),
                ["Authorization:KycStatusPilot:Accounts:1"]=other.Id.ToString()});
            authBuilder.WebHost.ConfigureKestrel(o=>o.Listen(IPAddress.Loopback,0));
            authBuilder.Services.AddScoped(_=>new AuthDbContext(options));
            Controllers(authBuilder,typeof(AccountSessionsController));Bearer(authBuilder,verifier);
            authBuilder.Services.AddRateLimiter(o=>{
                foreach(var name in new[]{"auth-sensitive","auth-session-validation"})
                    o.AddFixedWindowLimiter(name,x=>{x.PermitLimit=100;x.Window=TimeSpan.FromMinutes(1);x.QueueLimit=0;});
            });
            await using var auth=authBuilder.Build();
            auth.UseRouting();auth.UseRateLimiter();auth.UseAuthentication();auth.UseAuthorization();
            auth.MapControllers();
            WorkloadTokenApi.Map(auth,trust);
            Require(IdentityOperationsPilotApi.Map(auth,trust)&&KycStatusPilotApi.Map(auth),"Auth pilots missing");
            await auth.StartAsync();
            var authOrigin=Origin(auth);

            // Real Orchestra controller and relay implementation, no fake HttpMessageHandler.
            var req=new CertificateRequest("CN=localhost",tls,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            var san=new SubjectAlternativeNameBuilder();san.AddIpAddress(IPAddress.Loopback);req.CertificateExtensions.Add(san.Build());
            using var cert=req.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5),DateTimeOffset.UtcNow.AddHours(1));
            var orchestraBuilder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            orchestraBuilder.Configuration.Sources.Clear();
            orchestraBuilder.Configuration.AddInMemoryCollection(new Dictionary<string,string?>{
                ["IdentityOperations:Enabled"]="true",["DevelopmentTeam:OwnerId"]=owner.Id.ToString(),
                ["Node:AuthUrl"]=authOrigin,["IdentityOperations:WorkloadId"]=identity.ToString(),
                ["IdentityOperations:PrivateKeyPath"]=workloadPrivate,["Authorization:Jwt:Issuer"]=jwt.Issuer});
            orchestraBuilder.WebHost.ConfigureKestrel(o=>o.Listen(IPAddress.Loopback,0,l=>l.UseHttps(cert)));
            Controllers(orchestraBuilder,typeof(IdentityOperationsController));Bearer(orchestraBuilder,verifier);
            orchestraBuilder.Services.AddSingleton(sp=>new DevelopmentTeam(null!,sp.GetRequiredService<IConfiguration>()));
            orchestraBuilder.Services.AddHttpClient(IdentityOperationsClient.HttpClientName).ConfigurePrimaryHttpMessageHandler(LocalTransport);
            orchestraBuilder.Services.AddHttpClient("mysticego-browser-mfa-pilot").ConfigurePrimaryHttpMessageHandler(LocalTransport);
            orchestraBuilder.Services.AddSingleton<IdentityOperationsClient>();
            await using var orchestra=orchestraBuilder.Build();
            orchestra.UseAuthentication();orchestra.UseAuthorization();orchestra.MapControllers();
            orchestra.MapGet("/api/auth/browser/kyc/status",(HttpContext c,IHttpClientFactory clients)=>
                BrowserKycStatusPilot.Handle(c,clients,authOrigin,orchestra.Configuration["BrowserSession:Origin"])).RequireAuthorization();
            await orchestra.StartAsync();
            var orchestraOrigin=Origin(orchestra);
            orchestra.Configuration["BrowserSession:Origin"]=orchestraOrigin;
            using var http=new HttpClient(new HttpClientHandler{UseCookies=false,AllowAutoRedirect=false,UseProxy=false,
                ServerCertificateCustomValidationCallback=(_,peer,_,_)=>peer?.GetCertHashString()==cert.GetCertHashString()})
                {BaseAddress=new Uri(orchestraOrigin),Timeout=TimeSpan.FromSeconds(20)};
            const string status="/api/v1/orchestra/identity-operations/status",history="/api/v1/orchestra/identity-operations/metrics",
                kyc="/api/auth/browser/kyc/status";
            async Task<HttpResponseMessage> Get(string path,string token)
            {
                using var msg=new HttpRequestMessage(HttpMethod.Get,path);
                msg.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
                msg.Headers.Add("X-Mystic-Browser","1");return await http.SendAsync(msg);
            }
            async Task<JsonElement> Read(string path,string token)
            {
                using var r=await Get(path,token);
                Require(r.StatusCode==HttpStatusCode.OK&&r.Headers.CacheControl?.NoStore==true,
                    "Runtime read failed: "+path+" "+r.StatusCode);
                using var json=JsonDocument.Parse(await r.Content.ReadAsStringAsync());
                return json.RootElement.Clone();
            }
            async Task Expect(string path,string token,HttpStatusCode code)
            {
                using var r=await Get(path,token);
                Require(r.StatusCode==code,"Runtime denial failed: "+path+" "+r.StatusCode);
            }
            Require(IdentityOperationsClient.Parse(await Read(status,ownerToken)) is not null,"Real status contract failed");
            var metrics=IdentityMetricsContract.Parse(await Read(history,ownerToken));
            Require(metrics?.Hours.Sum(x=>x.Completed)==3&&metrics.Durations.Sum(x=>x.Count)==3,"SQLite metrics not transported");
            var personal=await Read(kyc,ownerToken);var otherPersonal=await Read(kyc,otherToken);
            Require(personal.EnumerateObject().Count()==2&&personal.GetProperty("state").GetString()=="pending"&&
                otherPersonal.GetProperty("state").GetString()=="not-started"&&!personal.GetProperty("verificationAvailable").GetBoolean(),
                "Personal state crossed account or exposed fields");
            await Expect(history,otherToken,HttpStatusCode.Forbidden);
            await using(var db=new AuthDbContext(options))
                await db.Set<WorkloadKeyState>().Where(x=>x.IdentityId==identity).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Revoked,true));
            await Expect(history,ownerToken,HttpStatusCode.ServiceUnavailable);
            // Personal status uses account authorization, not the revoked workload.
            Require((await Read(kyc,ownerToken)).GetProperty("state").GetString()=="pending","Workload revoke affected personal read");
            await using(var db=new AuthDbContext(options))
                await db.RefreshTokens.Where(x=>x.UserId==owner.Id&&x.SessionId==ownerSession).ExecuteDeleteAsync();
            await Expect(history,ownerToken,HttpStatusCode.Unauthorized);
            await Expect(kyc,ownerToken,HttpStatusCode.Unauthorized);
            Require((await Read(kyc,otherToken)).GetProperty("state").GetString()=="not-started","Unrelated account session affected");
            await auth.StopAsync();
            await Expect(kyc,otherToken,HttpStatusCode.BadGateway);
            await orchestra.StopAsync();
            Console.WriteLine("Identity paired runtime smoke passed (real local HTTP Auth + HTTPS Orchestra, SQLite, signed keys, account isolation, revocation and outage)");
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();try{dir.Delete(true);}catch{}}
    }
}
