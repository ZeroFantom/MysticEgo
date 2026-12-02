using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using MysticEgo.Distributed;
using Models.Commands;
using Models.Commands.SignalR;

internal static class ExecutionAuthorityHttpSmoke
{
    private sealed class LiveAuth:HttpMessageHandler
    {
        public HttpStatusCode Status=HttpStatusCode.NoContent;
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();Calls++;
            if(req.RequestUri?.Scheme!="https"||req.Headers.Authorization?.Scheme!="Bearer")
                throw new Exception("Invalid live Auth probe");
            return Task.FromResult(new HttpResponseMessage(Status));
        }
    }
    private sealed class Store(Guid id,Guid execution,string digest):IExecutionConsumeStore
    {
        private int consumed;
        public int Calls;
        public Task<bool> ConsumeAsync(Guid installation,Guid requested,CancellationToken ct)=>Task.FromResult(false);
        public Task<bool> ConsumeBoundAsync(Guid installation,Guid requested,string actual,CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();Calls++;
            if(installation!=id||requested!=execution||actual!=digest)
                throw new Npgsql.PostgresException("Denied","ERROR","ERROR","42501");
            return Task.FromResult(Interlocked.Exchange(ref consumed,1)==0);
        }
    }
    public static async Task Run()
    {
        var installation=Guid.NewGuid();var execution=Guid.NewGuid();
        var command=new CommandExecutionRequest{ExecutionId=execution,CommandId=CommandId.FromName("fixture.test"),
            RawArgs="one",NamedArgs=new Dictionary<string,object?>{{"number",42},{"nested",new[]{1,2}}},CallerId=Guid.NewGuid(),TimeoutSeconds=15};
        var frozen=ExecutionRequestBinding.Freeze(command);
        var digest=ExecutionRequestBinding.Digest(frozen);
        if(digest!=ExecutionRequestBinding.Digest(ExecutionRequestBinding.Freeze(frozen))||
            digest==ExecutionRequestBinding.Digest(frozen with {RawArgs="two"})||
            digest==ExecutionRequestBinding.Digest(frozen with {CommandId=CommandId.FromName("fixture.other")})||
            digest==ExecutionRequestBinding.Digest(frozen with {TimeoutSeconds=16})||
            digest==ExecutionRequestBinding.Digest(frozen with {CallerId=Guid.NewGuid()})||
            digest==ExecutionRequestBinding.Digest(frozen with {NamedArgs=new Dictionary<string,object?>{{"number",43}}}))
            throw new Exception("Execution request binding mismatch");
        var store=new Store(installation,execution,digest);var auth=new LiveAuth();
        var key=new SymmetricSecurityKey(RandomNumberGenerator.GetBytes(32));
        string Token(Guid id,string kind="agent",string use="device")=>new JwtSecurityTokenHandler().WriteToken(
            new JwtSecurityToken("fixture","fixture",new[]{new Claim("token_use",use),
                new Claim("identity_id",id.ToString("D")),new Claim("identity_kind",kind),new Claim(ClaimTypes.Role,kind)},
                expires:DateTime.UtcNow.AddMinutes(5),signingCredentials:new SigningCredentials(key,SecurityAlgorithms.HmacSha256)));
        using var rsa=RSA.Create(2048);
        var certRequest=new CertificateRequest("CN=localhost",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
        using var cert=certRequest.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddHours(1));
        var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
        builder.WebHost.ConfigureKestrel(k=>k.Listen(IPAddress.Loopback,0,listen=>listen.UseHttps(cert)));
        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>
            o.TokenValidationParameters=new(){ValidateIssuer=true,ValidIssuer="fixture",ValidateAudience=true,ValidAudience="fixture",
                ValidateIssuerSigningKey=true,IssuerSigningKey=key,ValidateLifetime=true});
        builder.Services.AddAuthorization();
        builder.Services.AddSingleton(new NodeOptions{Kind=NodeKind.Global,RequireExecutionAuthority=true,AuthUrl="https://auth.fixture.invalid"});
        builder.Services.AddSingleton<IExecutionConsumeStore>(store);
        builder.Services.AddHttpClient(LiveDeviceBoundary.ClientName).ConfigurePrimaryHttpMessageHandler(()=>auth);
        builder.Services.AddControllers().AddApplicationPart(typeof(ExecutionAuthorityController).Assembly);
        await using var app=builder.Build();
        app.UseRouting();app.UseAuthentication();app.UseAuthorization();app.MapControllers();
        await app.StartAsync();
        var url=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
        // Trust only this disposable fixture certificate, never used by production.
        using var http=new HttpClient(new HttpClientHandler{UseProxy=false,UseCookies=false,AllowAutoRedirect=false,
            ServerCertificateCustomValidationCallback=(_,presented,_,_)=>presented is not null&&
                CryptographicOperations.FixedTimeEquals(presented.GetCertHash(HashAlgorithmName.SHA256),cert.GetCertHash(HashAlgorithmName.SHA256))})
            {BaseAddress=new Uri(url),Timeout=TimeSpan.FromSeconds(10)};
        async Task Expect(Guid target,Guid id,string? token,HttpStatusCode expected,string? binding=null)
        {
            using var request=new HttpRequestMessage(HttpMethod.Post,$"/api/v1/execution-authority/installations/{target:D}/executions/{id:D}/consume");
            if(token is not null)request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
            if(binding is not null)request.Headers.Add("X-Mystic-Execution-Digest",binding);
            using var response=await http.SendAsync(request);
            if(response.StatusCode!=expected)throw new Exception($"Execution Authority HTTP: expected {expected}, got {response.StatusCode}");
        }
        var valid=Token(installation);
        await Expect(installation,execution,null,HttpStatusCode.Unauthorized);
        await Expect(installation,execution,Token(Guid.NewGuid()),HttpStatusCode.Unauthorized);
        await Expect(installation,execution,Token(installation,"local"),HttpStatusCode.Unauthorized);
        await Expect(installation,execution,Token(installation,"agent","account"),HttpStatusCode.Unauthorized);
        if(auth.Calls!=0||store.Calls!=0)throw new Exception("Invalid identity reached authority");
        auth.Status=HttpStatusCode.Unauthorized;
        await Expect(installation,execution,valid,HttpStatusCode.Unauthorized);
        auth.Status=HttpStatusCode.ServiceUnavailable;
        await Expect(installation,execution,valid,HttpStatusCode.ServiceUnavailable);
        if(store.Calls!=0)throw new Exception("Revoked device reached store");
        auth.Status=HttpStatusCode.NoContent;
        await Expect(installation,execution,valid,HttpStatusCode.BadRequest);
        await Expect(installation,execution,valid,HttpStatusCode.Forbidden,new string('F',64));
        await Expect(installation,Guid.NewGuid(),valid,HttpStatusCode.Forbidden,digest);
        using var client=new HttpsExecutionReservationAuthority(url,installation,_=>Task.FromResult(valid),http);
        if(await client.TryConsumeAsync(execution,default)||!await client.TryConsumeBoundAsync(execution,digest,default)||await client.TryConsumeBoundAsync(execution,digest,default))
            throw new Exception("Real HTTPS consume/replay mapping failed");
        await app.StopAsync();
        Console.WriteLine("Execution authority HTTPS smoke passed (real Kestrel TLS and JWT, simulated Auth and store)");
    }
}
