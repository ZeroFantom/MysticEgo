using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Api.Auth;

internal static class IdentityOperationsHttpSmoke
{
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options,JwtOptions jwt,string directory)
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        using var key=RSA.Create(2048);
        var keyPath=Path.Combine(directory,"identity-operations.public.pem");
        File.WriteAllText(keyPath,key.ExportSubjectPublicKeyInfoPem());
        var id=Guid.NewGuid();
        var trust=new WorkloadTrust(jwt,[new WorkloadGrant{IdentityId=id,PublicKeyPath=keyPath,KeyRevision=1,
            Audience=IdentityOperationsPilotApi.Audience,Scopes=[IdentityOperationsPilotApi.Scope,"diagnostics.other"]}]);
        await using(var db=new AuthDbContext(options))
        {
            db.ManagedIdentities.Add(new ManagedIdentity{Id=id,Name="identity-operations-fixture",Kind="agent",SecretHash="not-used"});
            await db.SaveChangesAsync();
            await trust.ApplyKeyRevisionsAsync(db,default);
        }
        async Task<string> Issue(string scope)
        {
            var now=DateTimeOffset.UtcNow;
            var proof=new WorkloadProof(id,Guid.NewGuid(),now.ToUnixTimeSeconds(),IdentityOperationsPilotApi.Audience,scope,"");
            proof=proof with{Signature=Convert.ToBase64String(key.SignData(WorkloadTrust.SigningInput(jwt.Issuer,proof),
                HashAlgorithmName.SHA256,RSASignaturePadding.Pss))};
            await using var db=new AuthDbContext(options);
            return (await trust.ExchangeAsync(db,proof,now,default))?.AccessToken??throw new Exception("Operations fixture token missing");
        }
        var token=await Issue(IdentityOperationsPilotApi.Scope);
        var other=await Issue("diagnostics.other");
        var account=new JwtTokenService(jwt).GenerateAccessToken(new User{Login="operations-account-fixture"},["system.developer"]).Token;
        var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Configuration.AddInMemoryCollection(new Dictionary<string,string?>{["Authorization:IdentityOperationsPilot:Enabled"]="true"});
        builder.Services.AddScoped(_=>new AuthDbContext(options));
        builder.Services.AddRateLimiter(o=>o.AddFixedWindowLimiter("auth-sensitive",x=>{
            x.PermitLimit=50;x.Window=TimeSpan.FromMinutes(1);x.QueueLimit=0;}));
        await using var app=builder.Build();
        app.UseRouting();app.UseRateLimiter();
        Require(IdentityOperationsPilotApi.Map(app,trust),"Operations pilot not mapped");
        await app.StartAsync();
        using var client=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){BaseAddress=new Uri(app.Urls.Single())};
        const string route="/api/auth/workloads/identity-operations/status";
        async Task<HttpResponseMessage> Get(string? bearer,string? header=null,string? value=null,string path=route)
        {
            using var request=new HttpRequestMessage(HttpMethod.Get,path);
            if(bearer is not null)request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",bearer);
            if(header is not null)request.Headers.TryAddWithoutValidation(header,value);
            return await client.SendAsync(request);
        }
        foreach(var denied in new string?[]{null,account,other,"invalid"})
            using(var response=await Get(denied))
                Require(response.StatusCode==HttpStatusCode.Unauthorized,"Operations accepted wrong credential");
        foreach(var header in new[]{"Origin","Cookie","X-Forwarded-Host"})
            using(var response=await Get(token,header,"fixture"))
                Require(response.StatusCode==HttpStatusCode.NotFound,"Operations accepted browser/forwarded request");
        using(var response=await Get(token,path:route+"?userId=fixture"))
            Require(response.StatusCode==HttpStatusCode.BadRequest,"Operations accepted selector");
        using(var response=await Get(token))
        {
            Require(response.StatusCode==HttpStatusCode.OK&&response.Headers.CacheControl?.NoStore==true,"Scoped operations read failed");
            using var json=JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var root=json.RootElement;
            Require(root.EnumerateObject().Count()==6&&root.GetProperty("mode").GetString()=="diagnostic-pilot"&&
                root.GetProperty("providerHealth").GetString()=="not-configured"&&
                root.GetProperty("workerHealth").GetString()=="not-configured","Unexpected operations response");
        }
        const string metricsRoute="/api/auth/workloads/identity-operations/metrics";
        foreach(var denied in new string?[]{null,account,other,"invalid"})
            using(var response=await Get(denied,path:metricsRoute))
                Require(response.StatusCode==HttpStatusCode.Unauthorized,"Metrics accepted wrong credential");
        using(var response=await Get(token,path:metricsRoute+"?provider=fixture"))
            Require(response.StatusCode==HttpStatusCode.BadRequest,"Metrics accepted selector");
        using(var response=await Get(token,"Origin","https://foreign.invalid",metricsRoute))
            Require(response.StatusCode==HttpStatusCode.NotFound,"Metrics accepted browser origin");
        using(var response=await Get(token,path:metricsRoute))
        {
            Require(response.StatusCode==HttpStatusCode.OK&&response.Headers.CacheControl?.NoStore==true,"Scoped metrics read failed");
            using var json=JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var root=json.RootElement;
            Require(root.EnumerateObject().Count()==8&&root.GetProperty("freshReplicas").GetString()=="none"&&
                root.GetProperty("staleReplicas").GetString()=="none"&&root.GetProperty("mode").GetString()=="diagnostic-pilot"&&
                root.GetProperty("hours").GetArrayLength()==24&&root.GetProperty("errors").GetArrayLength()==8&&
                root.GetProperty("durations").GetArrayLength()==4&&root.GetProperty("workerHealth").GetString()=="not-configured",
                "Unexpected metrics schema");
            foreach(var hour in root.GetProperty("hours").EnumerateArray())
                Require(hour.EnumerateObject().Count()==4&&hour.TryGetProperty("hourUtc",out _)&&hour.TryGetProperty("completed",out _)&&
                    hour.TryGetProperty("retrying",out _)&&hour.TryGetProperty("dead",out _),"Hourly metrics leaked unexpected fields");
        }
        await using(var db=new AuthDbContext(options))
            await db.Set<WorkloadKeyState>().Where(x=>x.IdentityId==id).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Revoked,true));
        using(var response=await Get(token))
            Require(response.StatusCode==HttpStatusCode.Unauthorized,"Revoked workload key retained operations access");
        using(var response=await Get(token,path:metricsRoute))
            Require(response.StatusCode==HttpStatusCode.Unauthorized,"Revoked workload key retained metrics access");
        await app.StopAsync();
        Console.WriteLine("Identity operations HTTP smoke passed (scope, account rejection, local boundary, key revocation)");
    }
}
