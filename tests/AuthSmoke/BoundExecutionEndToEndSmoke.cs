using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Server.Kestrel.Https;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Models.Commands;
using Models.Commands.SignalR;
using Models.Commands.SignalR.Clients;
using MysticEgo.Distributed;
using Npgsql;

internal static class BoundExecutionEndToEndSmoke
{
    // Test transport uses the exact provisioned SQL with a real restricted LOGIN.
    // The production host independently requires VerifyFull; CI PostgreSQL is
    // loopback and not TLS-enabled. Never expose this adapter outside the fixture.
    private sealed class Store(NpgsqlDataSource db):IExecutionConsumeStore
    {
        private async Task<bool> Call(string sql,Guid installation,Guid execution,string? digest,CancellationToken ct)
        {
            await using var cmd=db.CreateCommand(sql);
            cmd.Parameters.AddWithValue("i",installation);
            cmd.Parameters.AddWithValue("e",execution);
            if(digest is not null)cmd.Parameters.AddWithValue("d",digest);
            return await cmd.ExecuteScalarAsync(ct) is true;
        }
        public Task<bool> Register(Guid installation,Guid execution,string digest,CancellationToken ct)
            =>Call("SELECT execution_authority.register_bound_dispatch(@i,@e,@d)",installation,execution,digest,ct);
        public Task<bool> ConsumeAsync(Guid installation,Guid execution,CancellationToken ct)=>Task.FromResult(false);
        public Task<bool> ConsumeBoundAsync(Guid installation,Guid execution,string digest,CancellationToken ct)
            =>Call("SELECT execution_authority.consume_bound_dispatch(@i,@e,@d)",installation,execution,digest,ct);
        public Task<bool> CancelAsync(Guid installation,Guid execution,CancellationToken ct)
            =>Call("SELECT execution_authority.cancel_bound_dispatch(@i,@e)",installation,execution,null,ct);
    }
    private sealed class LiveAuth:HttpMessageHandler
    {
        public HttpStatusCode Status=HttpStatusCode.NoContent;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct)
        {ct.ThrowIfCancellationRequested();return Task.FromResult(new HttpResponseMessage(Status));}
    }
    public sealed class FixtureHub:Hub<IAgentClient> { }

    public static async Task Run(NpgsqlDataSource admin,NpgsqlDataSource dispatcher,Guid installation)
    {
        void Require(bool ok,string detail){if(!ok)throw new Exception("Bound execution E2E: "+detail);}
        async Task Exec(string sql){await using var cmd=admin.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        var dir=Directory.CreateTempSubdirectory("execution-bound-e2e-");
        try
        {
            var key=new SymmetricSecurityKey(RandomNumberGenerator.GetBytes(32));
            var token=new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken("fixture","fixture",
                new[]{new Claim("token_use","device"),new Claim("identity_id",installation.ToString("D")),
                    new Claim("identity_kind","agent"),new Claim(ClaimTypes.Role,"agent")},
                expires:DateTime.UtcNow.AddMinutes(10),signingCredentials:new SigningCredentials(key,SecurityAlgorithms.HmacSha256)));
            using var rsa=RSA.Create(2048);
            var certRequest=new CertificateRequest("CN=localhost",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            using var cert=certRequest.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddHours(1));
            bool Trusted(X509Certificate2? presented)=>presented is not null&&
                CryptographicOperations.FixedTimeEquals(presented.GetCertHash(HashAlgorithmName.SHA256),cert.GetCertHash(HashAlgorithmName.SHA256));
            HttpClientHandler Transport()=>new(){AllowAutoRedirect=false,UseProxy=false,UseCookies=false,
                ServerCertificateCustomValidationCallback=(_,presented,_,_)=>Trusted(presented)};
            var store=new Store(dispatcher);var auth=new LiveAuth();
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
            builder.Services.AddSignalR().AddJsonProtocol(p=>p.PayloadSerializerOptions=ContractsJsonOptions.Create());
            await using var app=builder.Build();
            app.UseRouting();app.UseAuthentication();app.UseAuthorization();app.MapControllers();
            app.MapHub<FixtureHub>("/fixture-execution").RequireAuthorization();
            await app.StartAsync();
            var url=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            using var http=new HttpClient(Transport()){Timeout=TimeSpan.FromSeconds(10)};
            using var authority=new HttpsExecutionReservationAuthority(url,installation,_=>Task.FromResult(token),http);
            AuthorityFencedExecutionLedger Fresh()
            {
                var path=Path.Combine(dir.FullName,Guid.NewGuid().ToString("N")+".db");
                SqliteExecutionReplayLedger.InitializeNew(path);
                return new(new SqliteExecutionReplayLedger(path),authority);
            }
            var ledger=Fresh();
            var effects=0;
            await using var connection=new HubConnectionBuilder().WithUrl(url+"/fixture-execution",opts=>
            {
                opts.AccessTokenProvider=()=>Task.FromResult<string?>(token);
                opts.Transports=HttpTransportType.LongPolling;
                opts.HttpMessageHandlerFactory=_=>Transport();
            }).AddJsonProtocol(p=>p.PayloadSerializerOptions=ContractsJsonOptions.Create()).Build();
            // The real receiver transport, serializer and durable admission are used;
            // this fixture intentionally substitutes a harmless counter for the OS invoker.
            using var handler=connection.On<CommandExecutionRequest,CommandExecutionResult>(nameof(IAgentClient.ExecuteCommand),async request=>
            {
                try
                {
                    if(!await ledger.TryReserveAsync(request.ExecutionId,default)||
                        !await ledger.TryStartBoundAsync(request,default))
                        return CommandExecutionResult.Fail(request.ExecutionId,request.CommandId,"denied","Fixture denied.",TimeSpan.Zero);
                    Interlocked.Increment(ref effects);
                    await ledger.RecordOutcomeAsync(request.ExecutionId,ExecutionLedgerOutcome.ReturnedSuccess,default);
                    return CommandExecutionResult.Ok(request.ExecutionId,request.CommandId,"fixture",TimeSpan.Zero);
                }
                catch(InvalidOperationException)
                {return CommandExecutionResult.Fail(request.ExecutionId,request.CommandId,"unconfirmed","Fixture denied.",TimeSpan.Zero);}
            });
            await connection.StartAsync();
            var hub=app.Services.GetRequiredService<IHubContext<FixtureHub,IAgentClient>>();
            Task<CommandExecutionResult> Send(CommandExecutionRequest request)
                =>hub.Clients.Client(connection.ConnectionId!).ExecuteCommand(request).WaitAsync(TimeSpan.FromSeconds(12));
            async Task<CommandExecutionRequest> Register()
            {
                var command=ExecutionRequestBinding.Freeze(new CommandExecutionRequest{
                    ExecutionId=Guid.NewGuid(),CommandId=CommandId.FromName("fixture.test"),RawArgs="one",
                    NamedArgs=new Dictionary<string,object?>{{"n",42},{"text","строка"}},CallerId=Guid.NewGuid(),TimeoutSeconds=15});
                Require(await store.Register(installation,command.ExecutionId,ExecutionRequestBinding.Digest(command),default),"register");
                return command;
            }
            var original=await Register();
            Require(!(await Send(original with {RawArgs="changed"})).Success&&effects==0,"modified payload executed");
            // Model a rolled-back/replaced local ledger; the independent consumed IDs remain.
            ledger=Fresh();
            Require((await Send(original)).Success&&effects==1,"original did not execute");
            ledger=Fresh();
            Require(!(await Send(original)).Success&&effects==1,"replay after local rollback executed");
            var cancelled=await Register();
            await ledger.RecordCancellationAsync(cancelled.ExecutionId,false,default);
            ledger=Fresh();
            Require(!(await Send(cancelled)).Success&&effects==1,"cancelled dispatch revived");
            var denied=await Register();
            auth.Status=HttpStatusCode.Unauthorized;
            Require(!(await Send(denied)).Success&&effects==1,"revoked device executed");
            auth.Status=HttpStatusCode.NoContent;
            var unavailable=await Register();
            await Exec("REVOKE EXECUTE ON FUNCTION execution_authority.consume_bound_dispatch(uuid,uuid,text) FROM fixture_dispatch_a");
            try{Require(!(await Send(unavailable)).Success&&effects==1,"authority capability loss executed");}
            finally{await Exec("GRANT EXECUTE ON FUNCTION execution_authority.consume_bound_dispatch(uuid,uuid,text) TO fixture_dispatch_a");}
            await connection.StopAsync();
            await app.StopAsync();
            Console.WriteLine("Bound execution E2E passed: SignalR wire, HTTPS/JWT, independent PostgreSQL, SQLite ledger, modification/replay/cancel/revocation/capability loss.");
        }
        finally{dir.Delete(true);}
    }
}
