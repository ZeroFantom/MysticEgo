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
using Models.Commands.Scanner;
using Microsoft.Extensions.Logging.Abstractions;
using System.Threading.Channels;
using System.Text.Json;
using MysticEgo.Distributed;
using Npgsql;

internal static class BoundExecutionEndToEndSmoke
{
    public sealed class FixtureHub:Hub<IAgentClient> { }
    public sealed class WireObservation
    {
        public Channel<string> Connections { get; }=Channel.CreateUnbounded<string>();
    }
    // Synthetic hub only: the production Agent client must register its real capability
    // and send an execution result. No production dispatch policy is bypassed or changed.
    public sealed class NativeFixtureHub(WireObservation observation):Hub<IAgentClient>
    {
        public Task<CapabilitySyncResponse> SyncCapabilities(CapabilitySyncRequest request)
        {
            if(!Guid.TryParse(request.MachineGuid,out var id)||
                !request.Capabilities.Any(c=>c.Id==CommandId.FromName("system.info")))
                throw new HubException("Fixture capability sync failed.");
            observation.Connections.Writer.TryWrite(Context.ConnectionId);
            return Task.FromResult(CapabilitySyncResponse.Ack(request.Capabilities.Count,id));
        }
        public Task ReportExecution(CommandExecutionResult result)=>Task.CompletedTask;
        public Task ReportProgress(CommandProgress progress)=>Task.CompletedTask;
    }
    // Count calls at the boundary, but execute the actual registered production command.
    // The disposable test host permits only the read-only system.info command.
    private sealed class ObservedInvoker(DefaultCommandInvoker actual):ICommandInvoker
    {
        private int calls;
        public int Calls=>Volatile.Read(ref calls);
        public Task<CommandResult> InvokeAsync(CommandContext context,CancellationToken ct=default)
        {
            Interlocked.Increment(ref calls);
            if(context.CommandId!=CommandId.FromName("system.info"))
                throw new InvalidOperationException("Only read-only fixture command permitted.");
            return actual.InvokeAsync(context,ct);
        }
    }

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
            var httpsCert=Environment.GetEnvironmentVariable("MYSTICEGO_AUTHORITY_FIXTURE_HTTPS_CERT");
            var httpsKey=Environment.GetEnvironmentVariable("MYSTICEGO_AUTHORITY_FIXTURE_HTTPS_KEY");
            if(string.IsNullOrWhiteSpace(httpsCert)||string.IsNullOrWhiteSpace(httpsKey)||
                !Path.IsPathFullyQualified(httpsCert)||!Path.IsPathFullyQualified(httpsKey))
                throw new Exception("Disposable HTTPS leaf required.");
            using var cert=X509Certificate2.CreateFromPemFile(httpsCert,httpsKey);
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
            var observation=new WireObservation();
            builder.Services.AddSingleton(observation);
            builder.Services.AddSignalR().AddJsonProtocol(p=>p.PayloadSerializerOptions=ContractsJsonOptions.Create());
            await using var app=builder.Build();
            app.UseRouting();app.UseAuthentication();app.UseAuthorization();app.MapControllers();
            app.MapHub<FixtureHub>("/fixture-execution").RequireAuthorization();
            app.MapHub<NativeFixtureHub>("/fixture-native-agent").RequireAuthorization();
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
            // Keep the old rollback/counter regression above. Independently exercise
            // the actual ClusterAgentClient, default TLS, capability scanner, registry,
            // DefaultCommandInvoker and read-only SystemInfoCommand.
            using var nativeAuthority=new HttpsExecutionReservationAuthority(url,installation,_=>Task.FromResult(token));
            using var nativeServices=new ServiceCollection().BuildServiceProvider();
            var assemblies=new[]{typeof(SystemInfoCommand).Assembly};
            var registry=new ClientCommandRegistry(assemblies);
            Require(registry.FindType(CommandId.FromName("system.info"))==typeof(SystemInfoCommand),"native command registration");
            var invoker=new ObservedInvoker(new DefaultCommandInvoker(registry,nativeServices,NullLogger<DefaultCommandInvoker>.Instance));
            var nativeHub=app.Services.GetRequiredService<IHubContext<NativeFixtureHub,IAgentClient>>();
            ClusterAgentClient NewAgent()
            {
                var path=Path.Combine(dir.FullName,Guid.NewGuid().ToString("N")+".db");
                SqliteExecutionReplayLedger.InitializeNew(path);
                return new ClusterAgentClient(new AgentHubClientOptions{
                    HubUrl=url+"/fixture-native-agent",ClientId=installation,
                    AccessTokenProvider=_=>Task.FromResult(token),CommandAssemblies=assemblies,
                    AutoHeartbeat=false,AutoSyncCapabilities=true,
                    ExecutionReplayLedger=new AuthorityFencedExecutionLedger(new SqliteExecutionReplayLedger(path),nativeAuthority)},
                    new CapabilityScanner(),invoker,NullLogger<ClusterAgentClient>.Instance);
            }
            async Task<CommandExecutionRequest> RegisterNative()
            {
                var command=ExecutionRequestBinding.Freeze(new CommandExecutionRequest{
                    ExecutionId=Guid.NewGuid(),CommandId=CommandId.FromName("system.info"),
                    CallerId=Guid.NewGuid(),TimeoutSeconds=15});
                Require(await store.RegisterBoundAsync(installation,command.ExecutionId,ExecutionRequestBinding.Digest(command),default),"native registration");
                return command;
            }
            var native=await RegisterNative();
            var changed=await RegisterNative();
            var blocked=await RegisterNative();
            async Task<string> Connect(ClusterAgentClient agent)
            {
                await agent.StartAsync();
                var id=await observation.Connections.Reader.ReadAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(15));
                Require(agent.IsConnected,"native client disconnected");
                return id;
            }
            Task<CommandExecutionResult> SendNative(string id,CommandExecutionRequest request)
                =>nativeHub.Clients.Client(id).ExecuteCommand(request).WaitAsync(TimeSpan.FromSeconds(15));
            await using(var firstAgent=NewAgent())
            {
                var id=await Connect(firstAgent);
                var result=await SendNative(id,native);
                Require(result.Success&&invoker.Calls==1&&result.ExecutionId==native.ExecutionId,"real system.info execution failed");
                var output=JsonSerializer.SerializeToElement(result.StructuredOutput);
                Require(output.ValueKind==JsonValueKind.Object&&output.GetProperty("processors").GetInt32()>0&&
                    output.GetProperty("version").GetString()==Environment.Version.ToString(),"real system.info output mismatch");
                Require(!(await SendNative(id,changed with {RawArgs="tampered"})).Success&&invoker.Calls==1,"tampered request reached real invoker");
                var receipt=await nativeHub.Clients.Client(id).CancelExecutionConfirmed(blocked.ExecutionId).WaitAsync(TimeSpan.FromSeconds(15));
                Require(receipt.ExecutionId==blocked.ExecutionId&&receipt.State==ExecutionCancellationState.StartBlocked,"native pre-start cancellation unconfirmed");
                Require(!(await SendNative(id,blocked)).Success&&invoker.Calls==1,"pre-cancelled request reached real invoker");
            }
            await using(var secondAgent=NewAgent())
            {
                var id=await Connect(secondAgent);
                Require(!(await SendNative(id,native)).Success&&invoker.Calls==1,"native replay after ledger replacement reached invoker");
                Require(!(await SendNative(id,blocked)).Success&&invoker.Calls==1,"native cancelled ID revived after ledger replacement");
                var revoked=await RegisterNative();
                await using(var db=new AuthDbContext(authDb))
                    await db.ManagedIdentities.Where(x=>x.Id==installation).ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,false));
                Require(!(await SendNative(id,revoked)).Success&&invoker.Calls==1,"revoked native client reached invoker");
                await using(var db=new AuthDbContext(authDb))
                    await db.ManagedIdentities.Where(x=>x.Id==installation).ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,true));
                var offline=await Register();
                var offlineNative=await RegisterNative();
                await auth.StopAsync();
                Require(!(await Send(offline)).Success&&effects==1,"Auth outage allowed execution");
                Require(!(await SendNative(id,offlineNative)).Success&&invoker.Calls==1,"Auth outage reached native invoker");
            }
            Console.WriteLine("Native Agent E2E passed: default TLS, ClusterAgentClient, capability sync, real registry/DefaultCommandInvoker/system.info, tamper, pre-start cancellation, ledger replacement, revocation and Auth outage.");
            await connection.StopAsync();
            await app.StopAsync();
            Console.WriteLine("Bound execution E2E passed: SignalR wire, HTTPS/JWT, independent PostgreSQL VerifyFull production adapter, wrong CA/hostname rejection, SQLite ledger, real Auth RSA device validation, modification/replay/cancel/revocation/capability loss/outage.");
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();try{dir.Delete(true);}catch{}}
    }
}
