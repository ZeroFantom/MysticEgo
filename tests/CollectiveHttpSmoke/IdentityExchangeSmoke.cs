using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using MysticEgo.Distributed;

internal static class IdentityExchangeSmoke
{
    private sealed class Exchange:HttpMessageHandler
    {
        public int Calls;
        public HttpStatusCode Status=HttpStatusCode.OK;
        public object? Body;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();Calls++;
            if(req.RequestUri?.AbsoluteUri!="https://auth.fixture.invalid/api/identities/token"||
                req.Method!=HttpMethod.Post||req.Headers.CacheControl?.NoStore!=true)
                throw new Exception("Invalid identity exchange request.");
            return Task.FromResult(new HttpResponseMessage(Status){Content=JsonContent.Create(Body),RequestMessage=req});
        }
    }
    public static async Task Run()
    {
        void Check(bool ok,string detail){if(!ok)throw new Exception("Identity exchange: "+detail);}
        async Task Denied(Func<Task<string>> call)
        {
            try{await call();}
            catch(InvalidOperationException){return;}
            throw new Exception("Untrusted identity exchange accepted.");
        }
        var id=Guid.NewGuid();
        var node=new NodeOptions{Kind=NodeKind.Agent,IdentityId=id.ToString("D"),IdentitySecret="fixture-only-secret",
            AuthUrl="https://auth.fixture.invalid",RequireExecutionAuthority=true};
        using var rsa=RSA.Create(2048);
        var key=new RsaSecurityKey(rsa){KeyId="fixture-key"};
        var expires=DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.AddMinutes(10).ToUnixTimeSeconds());
        string Token(Guid identity,string kind="agent",string use="device",string audience="fixture")
            =>new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken("fixture",audience,
                new[]{new Claim("sub",identity.ToString("D")),new Claim(ClaimTypes.NameIdentifier,identity.ToString("D")),
                    new Claim("identity_id",identity.ToString("D")),new Claim("identity_kind",kind),
                    new Claim(ClaimTypes.Role,kind),new Claim("token_use",use)},
                expires:expires.UtcDateTime,signingCredentials:new SigningCredentials(key,SecurityAlgorithms.RsaSha256)));
        var valid=Token(id);var handler=new Exchange();var allowKey=true;
        var services=new ServiceCollection();
        services.AddLogging();services.AddSingleton(node);
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>o.TokenValidationParameters=new()
        {
            ValidIssuer="fixture",ValidAudience="fixture",ValidateIssuer=true,ValidateAudience=true,ValidateLifetime=true,
            ValidateIssuerSigningKey=true,IssuerSigningKeyResolver=(_,_,kid,_)=>allowKey&&kid==key.KeyId?[key]:Array.Empty<SecurityKey>()
        });
        IdentityTokenSource.Register(services);
        services.AddHttpClient(IdentityTokenSource.ClientName).ConfigurePrimaryHttpMessageHandler(()=>handler);
        await using var sp=services.BuildServiceProvider();
        var source=sp.GetRequiredService<IdentityTokenSource>();
        object Reply(string token,Guid? identity=null,string kind="agent",DateTimeOffset? expiry=null)
            =>new{accessToken=token,identityId=identity??id,kind,expiresAt=expiry??expires};
        foreach(var body in new[]{Reply(valid,Guid.NewGuid()),Reply(valid,kind:"local"),Reply(Token(Guid.NewGuid())),
            Reply(Token(id,"local")),Reply(Token(id,use:"account")),Reply(Token(id,audience:"wrong")),
            Reply(valid,expiry:DateTimeOffset.UtcNow.AddHours(1)),Reply(valid,expiry:expires.AddMinutes(-1))})
        {handler.Body=body;await Denied(()=>source.GetAsync());}
        handler.Body=Reply(valid);handler.Status=HttpStatusCode.RedirectKeepVerb;
        await Denied(()=>source.GetAsync());
        handler.Status=HttpStatusCode.OK;
        var before=handler.Calls;
        Check(await source.GetAsync()==valid&&await source.GetAsync()==valid&&handler.Calls==before+1,"valid exchange/cache");
        allowKey=false;await Denied(()=>source.GetAsync());allowKey=true;
        foreach(var invalid in new[]{"http://127.0.0.1:5400","https://user@auth.fixture.invalid","https://auth.fixture.invalid/path",
            "https://auth.fixture.invalid/?x=1","https://auth.fixture.invalid/#fragment"})
        {
            node.AuthUrl=invalid;
            await Denied(()=>source.GetAsync());
        }
        // Real named transport must not forward the body through an HTTP 307.
        // Legacy loopback is explicitly permitted; strict mode refuses HTTP.
        var forwarded=0;
        var builder=WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        await using var app=builder.Build();
        app.MapPost("/api/identities/token",()=>Results.Redirect("/forwarded",preserveMethod:true));
        app.MapPost("/forwarded",()=>{Interlocked.Increment(ref forwarded);return Results.Ok(Reply(valid));});
        await app.StartAsync();
        var local=new NodeOptions{Kind=NodeKind.Agent,IdentityId=id.ToString("D"),IdentitySecret="fixture-only-secret",
            AuthUrl=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()};
        var legacyServices=new ServiceCollection();legacyServices.AddLogging();legacyServices.AddSingleton(local);
        IdentityTokenSource.Register(legacyServices);
        await using var legacy=legacyServices.BuildServiceProvider();
        await Denied(()=>legacy.GetRequiredService<IdentityTokenSource>().GetAsync());
        Check(forwarded==0,"credential body forwarded to redirect target");
        await app.StopAsync();
        Console.WriteLine("Identity exchange smoke passed: exact HTTPS origin, RSA trust and identity binding, cached key retirement, no credential redirect.");
    }
}
