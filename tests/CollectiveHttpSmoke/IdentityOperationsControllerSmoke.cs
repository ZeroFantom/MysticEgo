using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Security;
using MysticEgo.Api.Orchestra;
using MysticEgo.Api.Orchestra.Controllers;

internal static class IdentityOperationsControllerSmoke
{
    private sealed class OnlyOperations:ControllerFeatureProvider
    {
        protected override bool IsController(TypeInfo type)=>type.AsType()==typeof(IdentityOperationsController);
    }
    private sealed class Stub(Func<HttpRequestMessage,HttpResponseMessage> respond):HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {ct.ThrowIfCancellationRequested();return Task.FromResult(respond(request));}
    }
    private sealed class Factory(Func<HttpRequestMessage,HttpResponseMessage> reply):IHttpClientFactory
    {
        public HttpClient CreateClient(string name)=>new(new Stub(reply));
    }

    public static async Task Run()
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        var dir=Directory.CreateTempSubdirectory("operations-controller-");
        try
        {
            using var key=RSA.Create(2048);
            var path=Path.Combine(dir.FullName,"fixture.pem");
            File.WriteAllText(path,key.ExportPkcs8PrivateKeyPem());
            using var tls=RSA.Create(2048);
            var request=new CertificateRequest("CN=localhost",tls,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            var san=new SubjectAlternativeNameBuilder();san.AddIpAddress(IPAddress.Loopback);
            request.CertificateExtensions.Add(san.Build());
            using var cert=request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5),DateTimeOffset.UtcNow.AddHours(1));
            var owner=Guid.NewGuid();var workload=Guid.NewGuid();
            var jwtKey=new SymmetricSecurityKey(RandomNumberGenerator.GetBytes(32));
            string Token(Guid id,string role="system.developer",string kind="account")=>
                new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken("fixture","fixture",
                    [new Claim(ClaimTypes.NameIdentifier,id.ToString()),new Claim(ClaimTypes.Name,"fixture-user"),
                     new Claim(ClaimTypes.Role,role),new Claim("token_use",kind)],
                    expires:DateTime.UtcNow.AddMinutes(5),signingCredentials:new SigningCredentials(jwtKey,SecurityAlgorithms.HmacSha256)));
            var account=Token(owner);var outsider=Token(Guid.NewGuid());var ordinary=Token(owner,"audit");
            var device=Token(owner,kind:"device");var service=Token(owner,kind:"service");
            var hours=Enumerable.Range(0,24).Select(i=>new{
                hourUtc=new DateTime(2026,1,1,0,0,0,DateTimeKind.Utc).AddHours(i).ToString("yyyy-MM-dd'T'HH':00:00Z'",System.Globalization.CultureInfo.InvariantCulture),
                completed=1,retrying=0,dead=0}).ToArray();
            var codes=new[]{"source-unavailable","stale-observation","reconcile-conflict","invalid-observation","source-timeout","reconcile-failure","obsolete-attempt","lease-expired"};
            var bands=new[]{"under-1s","1-5s","over-5s","unknown"};
            var metrics=new{mode="diagnostic-pilot",hours,errors=codes.Select(code=>new{code,count=0}),
                durations=bands.Select((band,i)=>new{band,count=i==0?24:0}),quarantined="none",workerHealth="observed",
                freshReplicas="1-9",staleReplicas="none"};
            var proofIds=new HashSet<Guid>();
            int sessionChecks=0,reads=0,exchanges=0;
            var denySessionAt=0;var upstream=HttpStatusCode.OK;var malformed=false;
            HttpResponseMessage Reply(HttpRequestMessage r)
            {
                Require(r.RequestUri!.Host=="127.0.0.1"&&r.RequestUri.Port==5400&&
                    !r.Headers.Contains("Cookie")&&!r.Headers.Contains("Origin")&&!r.Headers.Contains("X-Mystic-Browser"),"Unexpected Auth transport");
                switch(r.RequestUri.AbsolutePath)
                {
                    case "/api/auth/sessions/validate":
                        Require(r.Method==HttpMethod.Get&&r.Headers.Authorization?.Parameter==account&&r.Content is null,"Session validation crossed account");
                        sessionChecks++;
                        return new(sessionChecks==denySessionAt?HttpStatusCode.Unauthorized:HttpStatusCode.NoContent);
                    case "/api/auth/workloads/token":
                        Require(r.Method==HttpMethod.Post&&r.Headers.Authorization is null,"Account bearer leaked to proof exchange");
                        var proof=r.Content!.ReadFromJsonAsync<WorkloadProof>().GetAwaiter().GetResult()!;
                        Require(proof.IdentityId==workload&&proof.Audience==IdentityOperationsClient.Audience&&
                            proof.Scope==IdentityOperationsClient.Scope&&proofIds.Add(proof.Nonce)&&
                            key.VerifyData(WorkloadTrust.SigningInput("fixture-issuer",proof),Convert.FromBase64String(proof.Signature),
                                HashAlgorithmName.SHA256,RSASignaturePadding.Pss),"Invalid service proof");
                        exchanges++;
                        return new(HttpStatusCode.OK){Content=JsonContent.Create(new{accessToken="fixture-service",expiresAt=DateTime.UtcNow.AddSeconds(90)})};
                    case "/api/auth/workloads/identity-operations/status":
                    case "/api/auth/workloads/identity-operations/metrics":
                        Require(r.Method==HttpMethod.Get&&r.Headers.Authorization?.Parameter=="fixture-service"&&r.Content is null,
                            "Incorrect diagnostics credential");
                        reads++;
                        if(upstream!=HttpStatusCode.OK)return new(upstream){Content=JsonContent.Create(new{detail="private-upstream-error"})};
                        if(malformed)return new(HttpStatusCode.OK){Content=JsonContent.Create(new{personId="private-upstream-error"})};
                        return new(HttpStatusCode.OK){Content=r.RequestUri.AbsolutePath.EndsWith("/metrics")
                            ?JsonContent.Create(metrics):JsonContent.Create(new{mode="diagnostic-pilot",webhookBacklog="1-9",
                                staleWebhookBacklog="none",unreconciledEvidence="none",providerHealth="not-configured",workerHealth="not-configured"})};
                    default:throw new Exception("Unexpected Auth route");
                }
            }

            var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            builder.Configuration.AddInMemoryCollection(new Dictionary<string,string?>{
                ["IdentityOperations:Enabled"]="true",["DevelopmentTeam:OwnerId"]=owner.ToString(),
                ["Node:AuthUrl"]="http://127.0.0.1:5400",["IdentityOperations:WorkloadId"]=workload.ToString(),
                ["IdentityOperations:PrivateKeyPath"]=path,["Authorization:Jwt:Issuer"]="fixture-issuer"});
            builder.WebHost.ConfigureKestrel(o=>o.Listen(IPAddress.Loopback,0,l=>l.UseHttps(cert)));
            builder.Services.AddControllers().ConfigureApplicationPartManager(m=>{
                m.ApplicationParts.Clear();m.ApplicationParts.Add(new AssemblyPart(typeof(IdentityOperationsController).Assembly));
                m.FeatureProviders.Clear();m.FeatureProviders.Add(new OnlyOperations());
            });
            builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>{
                o.TokenValidationParameters=new(){ValidateIssuer=true,ValidIssuer="fixture",ValidateAudience=true,ValidAudience="fixture",
                    ValidateIssuerSigningKey=true,IssuerSigningKey=jwtKey,ValidateLifetime=true};
            });
            builder.Services.AddAuthorization(o=>o.AddPolicy("operator",p=>p.RequireAuthenticatedUser().RequireAssertion(c=>!c.User.HasClaim("token_use","device"))));
            // Owner check uses configuration and claims only; no membership database in this fixture.
            builder.Services.AddSingleton(sp=>new DevelopmentTeam(null!,sp.GetRequiredService<IConfiguration>()));
            builder.Services.AddSingleton(new IdentityOperationsClient(new Factory(Reply),builder.Configuration));
            await using var app=builder.Build();
            app.UseAuthentication();app.UseAuthorization();app.MapControllers();
            await app.StartAsync();
            var origin=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            builder.Configuration["BrowserSession:Origin"]=origin;
            // Trust only this ephemeral fixture certificate, never disable TLS checking for arbitrary hosts.
            using var http=new HttpClient(new HttpClientHandler{UseCookies=false,AllowAutoRedirect=false,
                ServerCertificateCustomValidationCallback=(_,peer,_,_)=>peer?.GetCertHashString()==cert.GetCertHashString()})
                {BaseAddress=new Uri(origin)};
            const string status="/api/v1/orchestra/identity-operations/status",history="/api/v1/orchestra/identity-operations/metrics";
            async Task<HttpResponseMessage> Get(string route,string? bearer,bool browser=true,string? header=null,string? value=null)
            {
                using var msg=new HttpRequestMessage(HttpMethod.Get,route);
                if(bearer is not null)msg.Headers.Authorization=new AuthenticationHeaderValue("Bearer",bearer);
                if(browser)msg.Headers.Add("X-Mystic-Browser","1");
                if(header is not null)msg.Headers.TryAddWithoutValidation(header,value);
                return await http.SendAsync(msg);
            }
            async Task Denied(string route,string? bearer,HttpStatusCode expected,bool browser=true,string? header=null,string? value=null)
            {
                using var response=await Get(route,bearer,browser,header,value);
                Require(response.StatusCode==expected,"Unexpected controller status: "+response.StatusCode+" expected "+expected);
                Require(!(await response.Content.ReadAsStringAsync()).Contains("private-upstream-error"),"Upstream secret leaked");
            }
            foreach(var route in new[]{status,history})
            {
                await Denied(route,null,HttpStatusCode.Unauthorized);
                foreach(var bearer in new[]{outsider,ordinary,device,service})await Denied(route,bearer,HttpStatusCode.Forbidden);
                await Denied(route,account,HttpStatusCode.Forbidden,false);
                await Denied(route,account,HttpStatusCode.Forbidden,true,"Origin","https://foreign.invalid");
                await Denied(route,account,HttpStatusCode.NotFound,true,"X-Forwarded-Host","foreign.invalid");
                await Denied(route+"?userId=fixture",account,HttpStatusCode.BadRequest);
                builder.Configuration["IdentityOperations:Enabled"]="false";
                await Denied(route,account,HttpStatusCode.NotFound);
                builder.Configuration["IdentityOperations:Enabled"]="true";
            }
            Require(sessionChecks==0&&exchanges==0&&reads==0,"Denied local request reached Auth");
            using(var response=await Get(status,account))
            {
                Require(response.StatusCode==HttpStatusCode.OK&&response.Headers.CacheControl?.NoStore==true,"Owner status denied");
                using var json=JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                Require(IdentityOperationsClient.Parse(json.RootElement)!=null,"Status contract changed");
            }
            using(var response=await Get(history,account))
            {
                Require(response.StatusCode==HttpStatusCode.OK&&response.Headers.CacheControl?.NoStore==true,"Owner metrics denied");
                using var json=JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                Require(IdentityMetricsContract.Parse(json.RootElement)?.Hours.Length==24,"Metrics contract changed");
            }
            Require(sessionChecks==4&&exchanges==2&&reads==2,"Live check or workload exchange missing");
            denySessionAt=sessionChecks+1;
            await Denied(history,account,HttpStatusCode.Unauthorized);
            Require(reads==2&&exchanges==2,"Revoked session triggered diagnostics");
            denySessionAt=sessionChecks+2;
            await Denied(history,account,HttpStatusCode.Unauthorized);
            Require(reads==3&&exchanges==3,"Post-read session validation missing");
            denySessionAt=0;upstream=HttpStatusCode.Unauthorized;
            await Denied(history,account,HttpStatusCode.ServiceUnavailable);
            upstream=HttpStatusCode.OK;malformed=true;
            await Denied(history,account,HttpStatusCode.ServiceUnavailable);
            await app.StopAsync();
            Console.WriteLine("Identity Operations controller HTTPS smoke passed (JWT owner, local boundary, signed workload exchange, post-read revocation, strict DTO)");
        }
        finally{try{dir.Delete(true);}catch{}}
    }
}
