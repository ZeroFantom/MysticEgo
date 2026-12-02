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
using Microsoft.Extensions.Configuration;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Api.Auth.Controllers;
using Microsoft.IdentityModel.Tokens;
using Models.Commands;
using Models.Commands.SignalR;
using Models.Commands.SignalR.Clients;
using MysticEgo.Distributed;
using Npgsql;

internal static class BoundExecutionEndToEndSmoke
{
    public sealed class FixtureHub:Hub<IAgentClient> { }

    public static async Task Run(NpgsqlDataSource admin,string dispatcherConnection,Guid installation)
    {
        void Require(bool ok,string detail){if(!ok)throw new Exception("Bound execution E2E: "+detail);}
        async Task Exec(string sql){await using var cmd=admin.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        var dir=Directory.CreateTempSubdirectory("execution-bound-e2e-");
        try
        {
            using var issuer=RSA.Create(2048);
            var pub=Path.Combine(dir.FullName,"issuer.pub.pem");
            var priv=Path.Combine(dir.FullName,"issuer.private.pem");
            File.WriteAllText(pub,issuer.ExportSubjectPublicKeyInfoPem());
            File.WriteAllText(priv,issuer.ExportPkcs8PrivateKeyPem());
            var signing=new JwtOptions{Issuer="execution-fixture",Audience="execution-fixture",EnableKeyRing=true,
                PublicKeyPath=pub,PrivateKeyPath=priv};
            var publicTrust=new JwtOptions{Issuer=signing.Issuer,Audience=signing.Audience,EnableKeyRing=true,PublicKeyPath=pub};
            string Token(Guid identity,string kind="agent",bool expired=false)
            {
                var id=identity.ToString("D");
                return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(signing.Issuer,signing.Audience,
                    new[]{new Claim("token_use","device"),new Claim("identity_id",id),new Claim("sub",id),
                        new Claim(ClaimTypes.NameIdentifier,id),new Claim("identity_kind",kind),new Claim(ClaimTypes.Role,kind)},
                    notBefore:DateTime.UtcNow.AddMinutes(-1),expires:expired?DateTime.UtcNow.AddSeconds(-5):DateTime.UtcNow.AddMinutes(10),
                    signingCredentials:JwtSigningKeys.SigningKey(signing)));
            }
            var token=Token(installation);
            using var rsa=RSA.Create(2048);
            var certRequest=new CertificateRequest("CN=localhost",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            using var cert=certRequest.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddHours(1));
            bool Trusted(X509Certificate2? presented)=>presented is not null&&
                CryptographicOperations.FixedTimeEquals(presented.GetCertHash(HashAlgorithmName.SHA256),cert.GetCertHash(HashAlgorithmName.SHA256));
            HttpClientHandler Transport()=>new(){AllowAutoRedirect=false,UseProxy=false,UseCookies=false,
                ServerCertificateCustomValidationCallback=(_,presented,_,_)=>Trusted(presented)};
            // Real Auth MVC endpoint and persisted managed identity, separate from authority storage.
            var authDb=new DbContextOptionsBuilder<AuthDbContext>()
                .UseSqlite("Data Source="+Path.Combine(dir.FullName,"auth.db")).Options;
            await using(var db=new AuthDbContext(authDb))
            {
                await db.Database.EnsureCreatedAsync();
                await AccountSecuritySchema.UpgradeAsync(db,default);
                db.ManagedIdentities.Add(new ManagedIdentity{Id=installation,Name="execution-fixture",Kind="agent",SecretHash="not-used"});
                await db.SaveChangesAsync();
            }
            var authBuilder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            authBuilder.WebHost.ConfigureKestrel(k=>k.Listen(IPAddress.Loopback,0,listen=>listen.UseHttps(cert)));
            authBuilder.Configuration["Authorization:EnableLiveDeviceValidation"]="true";
            authBuilder.Services.AddSingleton(publicTrust);
            authBuilder.Services.AddScoped(_=>new AuthDbContext(authDb));
            authBuilder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>
                o.TokenValidationParameters=JwtSigningKeys.ValidationParameters(publicTrust));
            authBuilder.Services.AddAuthorization();
            authBuilder.Services.AddRateLimiter(o=>o.AddFixedWindowLimiter("auth-sensitive",x=>{
                x.PermitLimit=100;x.Window=TimeSpan.FromMinutes(1);x.QueueLimit=0;}));
            authBuilder.Services.AddControllers().AddApplicationPart(typeof(DeviceValidationController).Assembly);
            await using var auth=authBuilder.Build();
            auth.UseRouting();auth.UseRateLimiter();auth.UseAuthentication();auth.UseAuthorization();auth.MapControllers();
            await auth.StartAsync();
            var authOrigin=auth.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            using(var probe=new HttpClient(Transport()))
            {
                var live=new LiveDeviceValidation(probe,authOrigin);
                Require(await live.CheckAsync(installation,"agent","Bearer "+token,default)==LiveSessionResult.Active,"real Auth rejected valid device");
                Require(await live.CheckAsync(installation,"agent","Bearer "+Token(Guid.NewGuid()),default)==LiveSessionResult.Rejected,
                    "foreign device passed Auth");
                Require(await live.CheckAsync(installation,"agent","Bearer "+Token(installation,expired:true),default)==LiveSessionResult.Rejected,
                    "expired device accepted during clock skew");
            }
            // Exercise the production adapter, including its VerifyFull requirement.
            var connectionOptions=new NpgsqlConnectionStringBuilder(dispatcherConnection);
            var connectionFile=Path.Combine(dir.FullName,"authority.connection");
            File.WriteAllText(connectionFile,connectionOptions.ConnectionString);
            await using var store=new ExecutionAuthorityHost(connectionFile);
            var wrongCa=Environment.GetEnvironmentVariable("MYSTICEGO_RECOVERY_AUTHORITY_WRONG_CA");
            if(string.IsNullOrWhiteSpace(wrongCa)||!Path.IsPathFullyQualified(wrongCa)||!File.Exists(wrongCa))
                throw new Exception("Disposable foreign CA required.");
            var probeId=Guid.NewGuid();var probeDigest=new string('A',64);
            async Task RejectTls(NpgsqlConnectionStringBuilder bad,string name)
            {
                var file=Path.Combine(dir.FullName,name+".connection");
                File.WriteAllText(file,bad.ConnectionString);
                await using var untrusted=new ExecutionAuthorityHost(file);
                try{_ = await untrusted.RegisterBoundAsync(installation,probeId,probeDigest,default);}
                catch(NpgsqlException e) when(HasAuthenticationFailure(e)){return;}
                throw new Exception("Authority accepted or did not prove TLS rejection: "+name);
            }
            static bool HasAuthenticationFailure(Exception? error)
            {
                for(var current=error;current is not null;current=current.InnerException)
                    if(current is System.Security.Authentication.AuthenticationException)return true;
                return false;
            }
            var weak=new NpgsqlConnectionStringBuilder(dispatcherConnection){SslMode=SslMode.Disable};
            var weakFile=Path.Combine(dir.FullName,"weak.connection");
            File.WriteAllText(weakFile,weak.ConnectionString);
            var rejectedWeak=false;
            try{await using var invalid=new ExecutionAuthorityHost(weakFile);}
            catch(InvalidOperationException){rejectedWeak=true;}
            Require(rejectedWeak,"Non-VerifyFull connection configuration accepted");
            await RejectTls(new NpgsqlConnectionStringBuilder(dispatcherConnection){RootCertificate=wrongCa},"foreign-ca");
            // Prove the alternate DNS name reaches the same server under CA-only validation,
            // then require the real adapter to reject the mismatched SAN under VerifyFull.
            var caOnly=new NpgsqlConnectionStringBuilder(dispatcherConnection){Host="localhost",SslMode=SslMode.VerifyCA};
            await using(var reachable=NpgsqlDataSource.Create(caOnly.ConnectionString))
            await using(var tls=reachable.CreateCommand("SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()"))
                Require(await tls.ExecuteScalarAsync() is true,"Alternate DNS TLS fixture unreachable");
            await RejectTls(new NpgsqlConnectionStringBuilder(dispatcherConnection){Host="localhost"},"wrong-host");
            Require(await store.RegisterBoundAsync(installation,probeId,probeDigest,default),"Rejected TLS request mutated authority");
            Require(await store.CancelAsync(installation,probeId,default),"TLS probe cleanup failed");
            var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            builder.WebHost.ConfigureKestrel(k=>k.Listen(IPAddress.Loopback,0,listen=>listen.UseHttps(cert)));
            builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>
                o.TokenValidationParameters=JwtSigningKeys.ValidationParameters(publicTrust));
            builder.Services.AddAuthorization();
            builder.Services.AddSingleton(new NodeOptions{Kind=NodeKind.Global,RequireExecutionAuthority=true,AuthUrl=authOrigin});
            builder.Services.AddSingleton<IExecutionConsumeStore>(store);
            builder.Services.AddHttpClient(LiveDeviceBoundary.ClientName).ConfigurePrimaryHttpMessageHandler(()=>Transport());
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
                Require(await store.RegisterBoundAsync(installation,command.ExecutionId,ExecutionRequestBinding.Digest(command),default),"register");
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
            await using(var db=new AuthDbContext(authDb))
                await db.ManagedIdentities.Where(x=>x.Id==installation).ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,false));
            Require(!(await Send(denied)).Success&&effects==1,"revoked device executed");
            await using(var db=new AuthDbContext(authDb))
                await db.ManagedIdentities.Where(x=>x.Id==installation).ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,true));
            var unavailable=await Register();
            await Exec("REVOKE EXECUTE ON FUNCTION execution_authority.consume_bound_dispatch(uuid,uuid,text) FROM fixture_dispatch_a");
            try{Require(!(await Send(unavailable)).Success&&effects==1,"authority capability loss executed");}
            finally{await Exec("GRANT EXECUTE ON FUNCTION execution_authority.consume_bound_dispatch(uuid,uuid,text) TO fixture_dispatch_a");}
            var offline=await Register();
            await auth.StopAsync();
            Require(!(await Send(offline)).Success&&effects==1,"Auth outage allowed execution");
            await connection.StopAsync();
            await app.StopAsync();
            Console.WriteLine("Bound execution E2E passed: SignalR wire, HTTPS/JWT, independent PostgreSQL VerifyFull production adapter, wrong CA/hostname rejection, SQLite ledger, real Auth RSA device validation, modification/replay/cancel/revocation/capability loss/outage.");
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();try{dir.Delete(true);}catch{}}
    }
}
