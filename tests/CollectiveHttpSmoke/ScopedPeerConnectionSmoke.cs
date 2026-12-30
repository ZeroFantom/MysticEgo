using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Http.Connections.Features;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Models.Commands;
using Models.Commands.SignalR;
using Models.Commands.SignalR.Hub;
using Microsoft.Extensions.Logging.Abstractions;
using MysticEgo.Distributed;

internal static class ScopedPeerConnectionSmoke
{
    private sealed class Admission:IExecutionAdmission
    {
        public Guid Identity=Guid.NewGuid();
        public volatile bool Enabled=true;
        public int Calls;
        public Task<bool> AllowAsync(Guid id,CancellationToken ct)
        {ct.ThrowIfCancellationRequested();Interlocked.Increment(ref Calls);return Task.FromResult(Enabled&&id==Identity);}
    }

    private sealed class Dispatcher:IExecutionDispatcher,IExecutionRevocation
    {
        public readonly System.Collections.Concurrent.ConcurrentDictionary<string,byte> Revoked=new();
        public int PendingCount=>0;
        public int RevokeConnection(string id){Revoked.TryAdd(id,0);return 0;}
        public bool CompleteFrom(Guid id,string connection,Models.Commands.SignalR.CommandExecutionResult result)=>false;
        public bool ReportFrom(Guid id,string connection,CommandProgress progress)=>false;
        public Task<Models.Commands.SignalR.CommandExecutionResult> DispatchAsync(Guid id,
            Models.Commands.SignalR.CommandExecutionRequest request,TimeSpan timeout,
            IProgress<CommandProgress>? progress=null,CancellationToken ct=default)=>throw new NotSupportedException();
        public Task<Models.Commands.SignalR.CommandExecutionResult> DispatchToAnyAsync(
            Models.Commands.SignalR.CommandExecutionRequest request,TimeSpan timeout,
            IProgress<CommandProgress>? progress=null,CancellationToken ct=default)=>throw new NotSupportedException();
    }

    public sealed class ProbeState
    {
        public readonly TaskCompletionSource Started=new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource Release=new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Executed;
    }

    public sealed class FixtureHub(ProbeState state):Hub
    {
        public string Probe()
        {
            Interlocked.Increment(ref state.Executed);
            var transport=Context.Features.Get<IHttpTransportFeature>()?.TransportType;
            return $"{transport}:{Context.ConnectionId}";
        }
        public async Task<string> HeldResult()
        {
            state.Started.TrySetResult();
            await state.Release.Task.WaitAsync(Context.ConnectionAborted);
            return "private fixture result";
        }
    }

    private sealed class SlowAgent:IAgentClient
    {
        public readonly TaskCompletionSource Started=new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource<CommandExecutionResult> Reply=new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Task<CommandExecutionResult> ExecuteCommand(CommandExecutionRequest request)
        {Started.TrySetResult();return Reply.Task;}
        public Task RequestCapabilities()=>Task.CompletedTask;
        public Task UpdateConfiguration(ConfigurationUpdate update)=>Task.CompletedTask;
    }

    private sealed class SendHub:Hub<IAgentClient> { }

    private sealed class TestClients(IAgentClient agent):IHubClients<IAgentClient>
    {
        public IAgentClient All=>throw new NotSupportedException();
        public IAgentClient AllExcept(IReadOnlyList<string> excludedConnectionIds)=>throw new NotSupportedException();
        public IAgentClient Client(string connectionId)=>connectionId=="fixture-connection"?agent:throw new InvalidOperationException();
        public IAgentClient Clients(IReadOnlyList<string> connectionIds)=>throw new NotSupportedException();
        public IAgentClient Group(string groupName)=>throw new NotSupportedException();
        public IAgentClient GroupExcept(string groupName,IReadOnlyList<string> excludedConnectionIds)=>throw new NotSupportedException();
        public IAgentClient Groups(IReadOnlyList<string> groupNames)=>throw new NotSupportedException();
        public IAgentClient User(string userId)=>throw new NotSupportedException();
        public IAgentClient Users(IReadOnlyList<string> userIds)=>throw new NotSupportedException();
    }

    private sealed class TestContext(IAgentClient agent):IHubContext<SendHub,IAgentClient>
    {
        public IHubClients<IAgentClient> Clients {get;}=new TestClients(agent);
        public IGroupManager Groups=>throw new NotSupportedException();
    }

    private static async Task PendingRevocation()
    {
        var peer=new SlowAgent();var admission=new Admission();var registry=new InMemoryClientRegistry();
        await registry.RegisterAsync(new ClientRecord{ClientId=admission.Identity,ConnectionId="fixture-connection"});
        var dispatcher=new ExecutionDispatcher<SendHub>(new TestContext(peer),registry,null!,
            NullLogger<ExecutionDispatcher<SendHub>>.Instance,admission);
        var request=new CommandExecutionRequest{ExecutionId=Guid.NewGuid(),CommandId=CommandId.FromName("system.info"),TimeoutSeconds=30};
        var waiting=dispatcher.DispatchAsync(admission.Identity,request,TimeSpan.FromSeconds(30));
        await peer.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        if(dispatcher.RevokeConnection("another-connection")!=0||dispatcher.PendingCount!=1)
            throw new Exception("Revocation crossed connection boundary");
        if(dispatcher.RevokeConnection("fixture-connection")!=1)throw new Exception("Pending work not invalidated");
        var result=await waiting.WaitAsync(TimeSpan.FromSeconds(5));
        if(result.Success||result.ErrorCode!="peer_connection_revoked"||dispatcher.PendingCount!=0||peer.Reply.Task.IsCompleted)
            throw new Exception("Revoked wait blocked on remote response or claimed remote completion");
        var late=CommandExecutionResult.Ok(request.ExecutionId,request.CommandId,"fixture",TimeSpan.Zero);
        if(dispatcher.CompleteFrom(admission.Identity,"fixture-connection",late))
            throw new Exception("Late result accepted after revocation");
        peer.Reply.TrySetResult(late);
    }

    public static async Task Run()
    {
        await PendingRevocation();
        await Task.WhenAll(RunTransport(HttpTransportType.WebSockets), RunTransport(HttpTransportType.LongPolling));
    }

    private static async Task RunTransport(HttpTransportType transport)
    {
        var state=new ProbeState();
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        var admission=new Admission();var dispatcher=new Dispatcher();
        var key=new SymmetricSecurityKey(RandomNumberGenerator.GetBytes(32));
        string Token(params Claim[] claims)=>new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            "fixture","fixture",claims,expires:DateTime.UtcNow.AddMinutes(5),
            signingCredentials:new SigningCredentials(key,SecurityAlgorithms.HmacSha256)));
        var identity=new Claim("identity_id",admission.Identity.ToString("D"));
        var device=new Claim("token_use","device");
        var valid=Token(identity,device);
        var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>
            o.TokenValidationParameters=new(){ValidateIssuer=true,ValidIssuer="fixture",ValidateAudience=true,ValidAudience="fixture",
                ValidateIssuerSigningKey=true,IssuerSigningKey=key,ValidateLifetime=true});
        builder.Services.AddAuthorization();
        builder.Services.AddSingleton<IExecutionAdmission>(admission);
        builder.Services.AddSingleton(state);
        builder.Services.AddSingleton<IExecutionDispatcher>(dispatcher);
        builder.Services.AddSingleton<ScopedPeerHubFilter>();
        builder.Services.AddSignalR().AddHubOptions<FixtureHub>(o=>o.AddFilter<ScopedPeerHubFilter>());
        await using var app=builder.Build();
        app.UseAuthentication();app.UseAuthorization();
        app.MapHub<FixtureHub>("/fixture").RequireAuthorization();
        await app.StartAsync();
        HubConnection Connect(string token)=>new HubConnectionBuilder().WithUrl(app.Urls.Single()+"/fixture",o=>{
            o.AccessTokenProvider=()=>Task.FromResult<string?>(token);
            o.Transports=transport;
        }).Build();

        async Task<string> Probe(HubConnection client)
        {
            var value=await client.InvokeAsync<string>("Probe").WaitAsync(TimeSpan.FromSeconds(10));
            Require(client.ConnectionId!=null && value==$"{transport}:{client.ConnectionId}",
                "Negotiated a different transport or connection");
            return client.ConnectionId!;
        }
        async Task Denied(Task<string> request,string reason)
        {
            try { await request.WaitAsync(TimeSpan.FromSeconds(10)); }
            catch(Exception e) when(e is HubException or InvalidOperationException or OperationCanceledException or IOException)
            { return; }
            throw new Exception(reason);
        }

        // Missing or duplicated identity and account/service credentials never pass the filter.
        foreach(var claims in new[]{new[]{device},new[]{device,identity,identity},
            new[]{identity,new Claim("token_use","service")},new[]{identity}})
        {
            var principal=new ClaimsPrincipal(new ClaimsIdentity(claims,"fixture"));
            Require(!ScopedPeerHubFilter.TryIdentity(principal,out _),"Invalid device principal accepted");
        }
        await using(var client=Connect(valid))
        {
            await client.StartAsync();
            var first=await Probe(client);
            Require(state.Executed==1,"Authorized peer invocation failed");
            admission.Enabled=false;
            await Denied(client.InvokeAsync<string>("Probe"),"Revoked peer received a response");
            Require(state.Executed==1,"Revoked peer invocation reached handler");
            await client.StopAsync().WaitAsync(TimeSpan.FromSeconds(10));
            Require(dispatcher.Revoked.ContainsKey(first),"Revoked peer pending work not invalidated");

            // Reuse the same client. Its new transport connection must be admitted
            // independently, and revocation during a handler must hide the result.
            admission.Enabled=true;
            var before=admission.Calls;
            await client.StartAsync();
            var second=await Probe(client);
            Require(second!=first && admission.Calls>=before+2 && !dispatcher.Revoked.ContainsKey(second),
                "Reconnect reused stale admission or old connection revocation");
            var pending=client.InvokeAsync<string>("HeldResult");
            await state.Started.Task.WaitAsync(TimeSpan.FromSeconds(10));
            admission.Enabled=false;
            state.Release.TrySetResult();
            await Denied(pending,"Result exposed after mid-invocation revocation via "+transport);
            await client.StopAsync().WaitAsync(TimeSpan.FromSeconds(10));
            Require(dispatcher.Revoked.ContainsKey(second),"In-flight revocation not applied");
        }
        admission.Enabled=true;
        await using(var idle=Connect(valid))
        {
            var closed=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            idle.Closed+=_=>{closed.TrySetResult();return Task.CompletedTask;};
            await idle.StartAsync();
            var connection=await Probe(idle);
            admission.Enabled=false;
            // No inbound invocation: periodic monitor must close this idle connection.
            await closed.Task.WaitAsync(TimeSpan.FromSeconds(40));
            Require(dispatcher.Revoked.ContainsKey(connection),"Idle revoked peer not invalidated");
        }
        await app.StopAsync();
        Console.WriteLine($"Scoped peer connection smoke passed ({transport}, reconnect, invocation, in-flight and idle revocation)");
    }
}
