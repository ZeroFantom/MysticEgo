using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Configuration;
using Models.Autorization.Security;
using MysticEgo.Api.Orchestra;
using MysticEgo.Api.Orchestra.Controllers;
using MysticEgo.Distributed;

internal static class ScopedPeerAdmissionSmoke
{
    private sealed class LiveProbe : HttpMessageHandler
    {
        public System.Net.HttpStatusCode Status=System.Net.HttpStatusCode.NoContent;
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Calls++;
            if(request.RequestUri?.AbsoluteUri!="https://auth.fixture.invalid/api/auth/workloads/validate-peer"||
               request.Headers.Authorization?.Scheme!="Bearer")throw new Exception("Unexpected workload probe");
            return Task.FromResult(new HttpResponseMessage(Status));
        }
    }

    private sealed class DeviceProbe : HttpMessageHandler
    {
        public System.Net.HttpStatusCode Status=System.Net.HttpStatusCode.NoContent;
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Calls++;
            if(request.RequestUri?.AbsolutePath.StartsWith("/api/auth/devices/validate/",StringComparison.Ordinal)!=true||
                request.Headers.Authorization?.Parameter!="fixture.device.jwt")
                throw new Exception("Unexpected live device probe");
            return Task.FromResult(new HttpResponseMessage(Status));
        }
    }

    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("scoped-peer-");
        try
        {
            using var rsa=RSA.Create(2048);
            var pub=Path.Combine(dir.FullName,"issuer.pub.pem");
            var priv=Path.Combine(dir.FullName,"issuer.private.pem");
            File.WriteAllText(pub,rsa.ExportSubjectPublicKeyInfoPem());
            File.WriteAllText(priv,rsa.ExportPkcs8PrivateKeyPem());
            var jwt=new JwtOptions{Issuer="fixture-issuer",Audience="fixture-account",EnableKeyRing=true,PublicKeyPath=pub,PrivateKeyPath=priv};
            var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
                ["Managed:EnableScopedPeerAdmission"]="true",["Authorization:Jwt:EnableKeyRing"]="true"}).Build();
            var services=new ServiceCollection();
            services.AddSingleton<IConfiguration>(config);
            services.AddHttpClient();
            var deviceProbe=new DeviceProbe();
            services.AddHttpClient(LiveDeviceBoundary.ClientName).ConfigurePrimaryHttpMessageHandler(()=>deviceProbe);
            var probe=new LiveProbe();
            services.AddHttpClient("mysticego-live-workload").ConfigurePrimaryHttpMessageHandler(()=>probe);
            services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme).Configure(o=>
                o.TokenValidationParameters=JwtSigningKeys.ValidationParameters(jwt));
            using var provider=services.BuildServiceProvider();
            var node=new NodeOptions{DataPath=Path.Combine(dir.FullName,"node.db"),NodeId=Guid.NewGuid().ToString("D")};
            var state=new NodeState(node);
            var http=provider.GetRequiredService<IHttpClientFactory>();
            var network=new ManagedNetwork(state,config,http,new StationRegistry(config,node,http));
            var controller=new ManagedPeerController(network){ControllerContext=new ControllerContext{
                HttpContext=new DefaultHttpContext{RequestServices=provider}}};
            var bearer=provider.GetRequiredService<IOptionsMonitor<JwtBearerOptions>>();
            var org=Guid.NewGuid();var site=Guid.NewGuid();var agent=Guid.NewGuid();
            var foreignOrg=Guid.NewGuid();var foreignSite=Guid.NewGuid();var foreignAgent=Guid.NewGuid();
            ManagedNode Item(Guid id,string kind,Guid parent,bool enabled=true)
                =>new(id,kind,kind,parent,null,null,null,"https://fixture.invalid","test",enabled);
            var nodes=new[]{Item(org,"global",Guid.Empty),Item(site,"local",org),Item(agent,"agent",site),
                Item(foreignOrg,"global",Guid.Empty),Item(foreignSite,"local",foreignOrg),Item(foreignAgent,"agent",foreignSite)};
            Directory.CreateDirectory(Path.Combine(dir.FullName,"managed"));
            void Write()=>File.WriteAllText(Path.Combine(dir.FullName,"managed","nodes.json"),
                JsonSerializer.Serialize(nodes,new JsonSerializerOptions(JsonSerializerDefaults.Web)));
            Write();
            string Token(Guid id,string audience=ScopedPeerAdmissionClient.Audience,string scope=ScopedPeerAdmissionClient.Scope,string use="service",string? thumbprint=null)
            {
                var claims=new List<Claim>{new Claim("sub",id.ToString("D")),new Claim("identity_id",id.ToString("D")),
                    new Claim("token_use",use),new Claim("scope",scope),new Claim("jti",Guid.NewGuid().ToString("D"))};
                if(thumbprint is not null)claims.Add(new Claim("cnf",JsonSerializer.Serialize(new Dictionary<string,string>{{"x5t#S256",thumbprint}}),JsonClaimValueTypes.Json));
                return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(jwt.Issuer,audience,claims,
                    DateTime.UtcNow.AddSeconds(-1),DateTime.UtcNow.AddMinutes(2),JwtSigningKeys.SigningKey(jwt)));
            }
            int Call(Guid parent,Guid target,string token)
            {
                controller.Request.Headers.Authorization="Bearer "+token;
                var result=controller.VerifyScoped(parent,target,config,bearer).GetAwaiter().GetResult();
                return ((IStatusCodeActionResult)result).StatusCode??0;
            }
            void Check(bool ok,string message){if(!ok)throw new Exception(message);}
            Check(Call(site,agent,Token(site))==204&&Call(org,agent,Token(org))==204,"Valid scoped peer relationship denied");
            Check(Call(org,foreignAgent,Token(org))==403&&Call(site,foreignAgent,Token(site))==403,"Cross-organization peer access");
            Check(Call(site,agent,Token(org))==403&&Call(agent,agent,Token(agent))==403,"Identity or role boundary");
            Check(Call(site,agent,Token(site,scope:"admin.write"))==401&&
                Call(site,agent,Token(site,audience:"mysticego.service.other"))==401&&
                Call(site,agent,Token(site,use:"device"))==401,"Wrong workload scope, audience or type accepted");
            nodes[1]=nodes[1] with {Enabled=false};Write();
            Check(Call(org,agent,Token(org))==403&&Call(site,agent,Token(site))==403,"Disabled site allowed");
            nodes[1]=nodes[1] with {Enabled=true};nodes[0]=nodes[0] with {Enabled=false};Write();
            Check(Call(site,agent,Token(site))==403,"Disabled organization allowed");
            nodes[0]=nodes[0] with {Enabled=true};Write();
            using var tlsKey=RSA.Create(2048);using var otherKey=RSA.Create(2048);
            using var cert=new CertificateRequest("CN=fixture-peer",tlsKey,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1)
                .CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddMinutes(5));
            using var wrongCert=new CertificateRequest("CN=fixture-other",otherKey,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1)
                .CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddMinutes(5));
            var bound=Token(site,thumbprint:WorkloadCertificateBinding.Thumbprint(cert));
            config["Managed:RequireCertificateBoundWorkload"]="true";
            config["Node:AuthUrl"]="https://auth.fixture.invalid";
            controller.Request.Scheme="https";
            Check(Call(site,agent,bound)==401&&Call(site,agent,Token(site))==401,"Unbound or missing certificate accepted");
            controller.HttpContext.Connection.ClientCertificate=wrongCert;
            Check(Call(site,agent,bound)==401,"Stolen token accepted on foreign certificate");
            controller.HttpContext.Connection.ClientCertificate=cert;
            Check(Call(site,agent,bound)==204&&probe.Calls==1,"Bound peer rejected or live check bypassed");
            Check(controller.Verify(site,agent).GetAwaiter().GetResult() is ForbidResult,"Certificate flag permitted legacy route");
            controller.Request.Scheme="http";
            Check(Call(site,agent,bound)==401,"Bound peer accepted without HTTPS");
            controller.Request.Scheme="https";controller.HttpContext.Connection.ClientCertificate=null;
            config["Managed:RequireCertificateBoundWorkload"]="false";
            Check(Call(site,agent,bound)==401,"Legacy mode bypassed certificate binding");
            config["Managed:RequireLiveWorkloadTrust"]="true";
            config["Node:AuthUrl"]="https://auth.fixture.invalid";
            Check(Call(site,agent,Token(site))==204&&probe.Calls==2,"Live workload confirmation missing");
            probe.Status=System.Net.HttpStatusCode.Unauthorized;
            Check(Call(site,agent,Token(site))==401&&probe.Calls==3,"Revoked workload accepted");
            probe.Status=System.Net.HttpStatusCode.ServiceUnavailable;
            Check(Call(site,agent,Token(site))==503&&probe.Calls==4,"Unavailable Auth failed open");
            Check(Call(site,agent,Token(org))==403&&probe.Calls==4,"Foreign token forwarded");
            config["Node:AuthUrl"]="http://auth.fixture.invalid";
            Check(Call(site,agent,Token(site))==503&&probe.Calls==4,"Insecure Auth probe accepted");
            config["Managed:RequireLiveDeviceValidation"]="true";
            config["Node:AuthUrl"]="https://auth.fixture.invalid";
            controller.HttpContext.User=new ClaimsPrincipal(new ClaimsIdentity(new[]{
                new Claim("token_use","device"),new Claim("identity_id",site.ToString("D")),
                new Claim("identity_kind","local"),new Claim(ClaimTypes.Role,"local")},"fixture"));
            controller.Request.Headers.Authorization="Bearer fixture.device.jwt";
            int Legacy()=>((IStatusCodeActionResult)controller.Verify(site,agent).GetAwaiter().GetResult()).StatusCode??0;
            Check(Legacy()==204&&deviceProbe.Calls==1,"Live device confirmation missing");
            deviceProbe.Status=System.Net.HttpStatusCode.Unauthorized;
            Check(Legacy()==401&&deviceProbe.Calls==2,"Revoked device admitted");
            deviceProbe.Status=System.Net.HttpStatusCode.ServiceUnavailable;
            Check(Legacy()==503&&deviceProbe.Calls==3,"Device Auth unavailable failed open");
            config["Node:AuthUrl"]="http://auth.fixture.invalid";
            Check(Legacy()==503&&deviceProbe.Calls==3,"Insecure device probe accepted");
            config["Managed:EnableScopedPeerAdmission"]="false";
            Check(Call(site,agent,Token(site))==404,"Disabled pilot exposed route");
            config["Managed:RequireScopedPeerAdmission"]="true";
            Check(controller.Verify(site,agent).GetAwaiter().GetResult() is ForbidResult,"Legacy bypass under strict mode");
            Console.WriteLine("Scoped peer admission smoke passed (scope, identity, live topology, disabled ancestors and strict legacy gate)");
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();try{dir.Delete(true);}catch{}}
    }
}
