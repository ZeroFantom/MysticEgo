using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Models.Commands.SignalR.Hub;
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
        public bool ReportFrom(Guid id,string connection,Models.Commands.SignalR.CommandProgress progress)=>false;
        public Task<Models.Commands.SignalR.CommandExecutionResult> DispatchAsync(Guid id,
            Models.Commands.SignalR.CommandExecutionRequest request,TimeSpan timeout,
            IProgress<Models.Commands.SignalR.CommandProgress>? progress=null,CancellationToken ct=default)=>throw new NotSupportedException();
        public Task<Models.Commands.SignalR.CommandExecutionResult> DispatchToAnyAsync(
            Models.Commands.SignalR.CommandExecutionRequest request,TimeSpan timeout,
            IProgress<Models.Commands.SignalR.CommandProgress>? progress=null,CancellationToken ct=default)=>throw new NotSupportedException();
    }

    public sealed class FixtureHub:Hub
    {
        public static int Executed;
        public string Probe(){Interlocked.Increment(ref Executed);return Context.ConnectionId;}
    }

    public static async Task Run()
    {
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
        builder.Services.AddSingleton<IExecutionDispatcher>(dispatcher);
        builder.Services.AddSingleton<ScopedPeerHubFilter>();
        builder.Services.AddSignalR().AddHubOptions<FixtureHub>(o=>o.AddFilter<ScopedPeerHubFilter>());
        await using var app=builder.Build();
        app.UseAuthentication();app.UseAuthorization();
        app.MapHub<FixtureHub>("/fixture").RequireAuthorization();
        await app.StartAsync();
        HubConnection Connect(string token)=>new HubConnectionBuilder().WithUrl(app.Urls.Single()+"/fixture",o=>{
            o.AccessTokenProvider=()=>Task.FromResult<string?>(token);
            o.Transports=Microsoft.AspNetCore.Http.Connections.HttpTransportType.LongPolling;
        }).Build();

        // Missing or duplicated identity and account/service credentials never pass the filter.
        foreach(var claims in new[]{new[]{device},new[]{device,identity,identity},
            new[]{identity,new Claim("token_use","service")},new[]{identity}})
        {
            var principal=new ClaimsPrincipal(new ClaimsIdentity(claims,"fixture"));
            Require(!ScopedPeerHubFilter.TryIdentity(principal,out _),"Invalid device principal accepted");
        }
        await using(var first=Connect(valid))
        {
            await first.StartAsync();
            var connection=await first.InvokeAsync<string>("Probe").WaitAsync(TimeSpan.FromSeconds(10));
            Require(FixtureHub.Executed==1,"Authorized peer invocation failed");
            admission.Enabled=false;
            try{await first.InvokeAsync<string>("Probe").WaitAsync(TimeSpan.FromSeconds(10));}
            catch(Exception e) when(e is HubException or InvalidOperationException or OperationCanceledException or System.IO.IOException){}
            Require(FixtureHub.Executed==1,"Revoked peer invocation reached handler");
            for(var i=0;i<50&&!dispatcher.Revoked.ContainsKey(connection);i++)await Task.Delay(100);
            Require(dispatcher.Revoked.ContainsKey(connection),"Revoked peer pending work not invalidated");
        }
        admission.Enabled=true;
        await using(var idle=Connect(valid))
        {
            var closed=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            idle.Closed+=_=>{closed.TrySetResult();return Task.CompletedTask;};
            await idle.StartAsync();
            var connection=await idle.InvokeAsync<string>("Probe").WaitAsync(TimeSpan.FromSeconds(10));
            admission.Enabled=false;
            // No inbound invocation: periodic monitor must close this idle connection.
            await closed.Task.WaitAsync(TimeSpan.FromSeconds(40));
            Require(dispatcher.Revoked.ContainsKey(connection),"Idle revoked peer not invalidated");
        }
        await app.StopAsync();
        Console.WriteLine("Scoped peer connection smoke passed (real SignalR, invocation and idle revocation)");
    }
}
