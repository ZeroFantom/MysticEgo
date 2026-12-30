using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using MysticEgo.Api.Orchestra;
using MysticEgo.Distributed;

internal static class ParentAuthorizationSmoke
{
    private sealed class Auth(Guid id):HttpMessageHandler
    {
        public int Calls;
        public HttpStatusCode Status=HttpStatusCode.NoContent;
        public string? Expected;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Calls++;
            if(request.RequestUri?.AbsoluteUri!=$"https://auth.fixture.invalid/api/auth/devices/validate/{id:D}/global"||
                request.Headers.Authorization?.Parameter!=Expected||request.Headers.CacheControl?.NoStore!=true)
                throw new Exception("Parent credential not forwarded exactly.");
            return Task.FromResult(new HttpResponseMessage(Status));
        }
    }

    public static async Task Run()
    {
        var id=Guid.NewGuid();
        using var rsa=RSA.Create(2048);
        var key=new RsaSecurityKey(rsa){KeyId="parent-fixture"};
        var services=new ServiceCollection();
        services.AddLogging();
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>o.TokenValidationParameters=new()
        {
            ValidIssuer="fixture",ValidAudience="fixture",ValidateIssuer=true,ValidateAudience=true,ValidateLifetime=true,
            ValidateIssuerSigningKey=true,IssuerSigningKeyResolver=(_,_,kid,_)=>kid==key.KeyId?[key]:Array.Empty<SecurityKey>()
        });
        using var provider=services.BuildServiceProvider();
        var boundary=new ParentAuthorization(provider.GetRequiredService<IOptionsMonitor<JwtBearerOptions>>());
        var auth=new Auth(id);
        using var http=new HttpClient(auth);
        string Token(string kind="global",string use="device",string audience="fixture",bool duplicate=false,DateTime? expires=null)
        {
            var claims=new List<Claim>{new("sub",id.ToString("D")),new(ClaimTypes.NameIdentifier,id.ToString("D")),
                new("identity_id",id.ToString("D")),new("identity_kind",kind),new(ClaimTypes.Role,kind),new("token_use",use)};
            if(duplicate)claims.Add(new("identity_id",id.ToString("D")));
            return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken("fixture",audience,claims,
                expires:expires??DateTime.UtcNow.AddMinutes(5),signingCredentials:new SigningCredentials(key,SecurityAlgorithms.RsaSha256)));
        }
        var headers=new HeaderDictionary();
        headers["Authorization"]="Bearer unrelated-account-token";
        async Task<ParentAuthorization.Decision> Check()=>await boundary.CheckRequiredAsync(headers,http,"https://auth.fixture.invalid",default);
        void Require(bool ok,string detail){if(!ok)throw new Exception("Parent boundary: "+detail);}
        Require(await Check() is {Status:LiveSessionResult.Active,Identity:null}&&auth.Calls==0,"absent header");
        foreach(var invalid in new[]{"",Token("agent"),Token(use:"account"),Token(audience:"wrong"),Token(duplicate:true),Token(expires:DateTime.UtcNow.AddSeconds(-30)),"bad.token"})
        {
            headers[ParentAuthorization.Header]=invalid;
            Require(await Check() is {Status:LiveSessionResult.Rejected,Identity:null}&&auth.Calls==0,"malformed credential forwarded");
        }
        var valid=Token();
        headers[ParentAuthorization.Header]=new Microsoft.Extensions.Primitives.StringValues(new[]{valid,valid});
        Require(await Check() is {Status:LiveSessionResult.Rejected}&&auth.Calls==0,"duplicate header");
        headers[ParentAuthorization.Header]=valid;auth.Expected=valid;
        Require(await Check() is {Status:LiveSessionResult.Active,Identity:{ } actual,Kind:"global"}&&actual==id,"valid parent");
        auth.Status=HttpStatusCode.Unauthorized;
        Require(await Check() is {Status:LiveSessionResult.Rejected,Identity:null},"revoked parent treated as active");
        auth.Status=HttpStatusCode.ServiceUnavailable;
        Require(await Check() is {Status:LiveSessionResult.Unavailable,Identity:null}&&auth.Calls==3,"outage or cached allow");
        await OrganizationSitesSmoke.Run(id, boundary, valid);
        Console.WriteLine("Parent credential boundary smoke passed: exact RSA device, no account substitution, duplicate denial, live revocation and outage.");
    }
}
