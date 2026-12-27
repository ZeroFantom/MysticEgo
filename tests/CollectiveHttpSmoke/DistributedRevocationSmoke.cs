using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.IdentityModel.Tokens;
using Models.Commands;
using Models.Commands.SignalR;
using Models.Commands.SignalR.Hub;
using MysticEgo.Distributed;

internal static class DistributedRevocationSmoke
{
    private sealed class AuthProbe:HttpMessageHandler
    {
        public HttpStatusCode Status=HttpStatusCode.NoContent;
        public int Calls;
        public string[] RetryAfter=[];
        public Uri? FinalEndpoint;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if(req.RequestUri?.AbsoluteUri!="https://auth.fixture.invalid/api/auth/sessions/validate"||
               req.Method!=HttpMethod.Get||req.Headers.Authorization?.Scheme!="Bearer"||req.Content!=null||
               req.Headers.Contains("Cookie"))throw new Exception("Invalid live-session transport");
            Interlocked.Increment(ref Calls);
            var response=new HttpResponseMessage(Status)
            {
                RequestMessage=FinalEndpoint is null?req:new HttpRequestMessage(HttpMethod.Get,FinalEndpoint)
            };
            if(RetryAfter.Length>0)response.Headers.TryAddWithoutValidation("Retry-After",RetryAfter);
            return Task.FromResult(response);
        }
    }

    private sealed class DeniedPeer:IExecutionAdmission
    {
        public int Calls;
        public Task<bool> AllowAsync(Guid clientId,CancellationToken ct)
        {ct.ThrowIfCancellationRequested();Calls++;return Task.FromResult(false);}
    }

    public static async Task Run()
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        var key=new SymmetricSecurityKey(RandomNumberGenerator.GetBytes(32));
        string Token(params Claim[] claims)=>new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            "fixture","fixture",claims,expires:DateTime.UtcNow.AddMinutes(5),
            signingCredentials:new SigningCredentials(key,SecurityAlgorithms.HmacSha256)));
        var sid=new Claim("mystic_session",Guid.NewGuid().ToString("D"));
        var permission=new Claim("fixture_permission","yes");
        var valid=Token(sid,permission);
        var probe=new AuthProbe();var executed=0;
        var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>
            o.TokenValidationParameters=new(){ValidateIssuer=true,ValidIssuer="fixture",ValidateAudience=true,ValidAudience="fixture",
                ValidateIssuerSigningKey=true,IssuerSigningKey=key,ValidateLifetime=true});
        builder.Services.AddAuthorization(o=>o.AddPolicy("fixture",p=>p.RequireAuthenticatedUser().RequireClaim("fixture_permission","yes")));
        builder.Services.AddHttpClient("mysticego-live-session").ConfigurePrimaryHttpMessageHandler(()=>probe);
        await using var app=builder.Build();
        app.UseRouting();app.UseAuthentication();
        app.UseLiveAccountBoundary(LiveAccountSession.Endpoint("https://auth.fixture.invalid"));
        app.UseAuthorization();
        app.MapGet("/strict",()=>{Interlocked.Increment(ref executed);return Results.NoContent();})
            .WithMetadata(new RequireCurrentAccountAttribute()).RequireAuthorization("fixture");
        app.MapGet("/contradictory",()=>Results.Ok()).WithMetadata(new RequireCurrentAccountAttribute()).AllowAnonymous();
        app.MapGet("/public",()=>Results.Ok()).AllowAnonymous();
        await app.StartAsync();
        using var http=new HttpClient(new HttpClientHandler{UseProxy=false,UseCookies=false,AllowAutoRedirect=false})
            {BaseAddress=new Uri(app.Urls.Single())};
        async Task Expect(string route,string? token,HttpStatusCode expected,bool denied=false,int? retryAfter=null)
        {
            using var request=new HttpRequestMessage(HttpMethod.Get,route);
            if(token!=null)request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
            using var response=await http.SendAsync(request);
            Require(response.StatusCode==expected,"Unexpected live-boundary status "+response.StatusCode+" expected "+expected);
            if(denied)Require(response.Headers.CacheControl?.NoStore==true,"Missing no-store on boundary denial");
            var expectedRetry=retryAfter?.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var actualRetry=response.Headers.TryGetValues("Retry-After",out var values)?values.ToArray():[];
            Require(expectedRetry is null?actualRetry.Length==0:actualRetry.SequenceEqual([expectedRetry]),
                "Unexpected live-boundary Retry-After");
        }
        async Task VerifyRetryAfterAsync()
        {
            probe.Status=HttpStatusCode.TooManyRequests;
            probe.RetryAfter=["60"];
            await Expect("/strict",valid,HttpStatusCode.ServiceUnavailable,true,60);
            probe.Status=HttpStatusCode.ServiceUnavailable;
            await Expect("/strict",valid,HttpStatusCode.ServiceUnavailable,true,60);
            probe.Status=HttpStatusCode.TooManyRequests;
            foreach(var invalid in new[]{new[]{"0"},new[]{"-1"},new[]{"301"},new[]{"999999999999999999"},
                new[]{"invalid"},new[]{"60, 120"},new[]{"60","120"},new[]{"Wed, 21 Oct 2015 07:28:00 GMT"}})
            {
                probe.RetryAfter=invalid;
                await Expect("/strict",valid,HttpStatusCode.ServiceUnavailable,true);
            }
            probe.RetryAfter=["60"];
            probe.FinalEndpoint=new Uri("https://other.invalid/api/auth/sessions/validate");
            await Expect("/strict",valid,HttpStatusCode.ServiceUnavailable,true);
            probe.FinalEndpoint=null;
            foreach(var status in new[]{HttpStatusCode.Unauthorized,HttpStatusCode.Forbidden})
            {
                probe.Status=status;
                await Expect("/strict",valid,HttpStatusCode.Unauthorized,true);
            }
            probe.Status=HttpStatusCode.InternalServerError;
            await Expect("/strict",valid,HttpStatusCode.ServiceUnavailable,true);
            Require(probe.Calls==14&&executed==0,"Throttled or invalid upstream response retried or reached execution");
            probe.Status=HttpStatusCode.NoContent;
            await Expect("/strict",valid,HttpStatusCode.NoContent);
            Require(probe.Calls==15&&executed==1,"Live validation did not recover");
        }

        await VerifyRetryAfterAsync();
        // Start the revocation cases with clean counters and an unthrottled Auth response.
        probe.RetryAfter=[];
        probe.Calls=executed=0;
        foreach(var token in new string?[]{null,"invalid.jwt.signature",Token(permission),Token(permission,sid,sid),
            Token(permission,new Claim("mystic_session","invalid")),Token(permission,sid,new Claim("token_use","device")),
            Token(permission,sid,new Claim("token_use","service"))})
            await Expect("/strict",token,HttpStatusCode.Unauthorized,true);
        await Expect("/contradictory",valid,HttpStatusCode.Unauthorized,true);
        await Expect("/public",null,HttpStatusCode.OK);
        Require(probe.Calls==0&&executed==0,"Invalid credentials reached Auth or handler");
        await Expect("/strict",valid,HttpStatusCode.NoContent);
        Require(probe.Calls==1&&executed==1,"Live request not admitted");
        await Expect("/strict",Token(sid),HttpStatusCode.Forbidden);
        Require(probe.Calls==2&&executed==1,"Live session bypassed role permission");
        probe.Status=HttpStatusCode.Unauthorized;
        await Expect("/strict",valid,HttpStatusCode.Unauthorized,true);
        probe.Status=HttpStatusCode.ServiceUnavailable;
        await Expect("/strict",valid,HttpStatusCode.ServiceUnavailable,true);
        Require(probe.Calls==4&&executed==1,"Revocation or outage reached execution");
        await app.StopAsync();

        // Denied peer must be rejected before registry lookup or SignalR send.
        // Null dependencies deliberately detect any accidental continuation past this guard.
        var admission=new DeniedPeer();
        var dispatcher=new ExecutionDispatcher<FixtureHub>(null!,null!,null!,
            NullLogger<ExecutionDispatcher<FixtureHub>>.Instance,admission);
        var result=await dispatcher.DispatchAsync(Guid.NewGuid(),new CommandExecutionRequest{
            ExecutionId=Guid.NewGuid(),CommandId=CommandId.FromName("system.info"),RawArgs="",TimeoutSeconds=5
        },TimeSpan.FromSeconds(5));
        Require(!result.Success&&result.ErrorCode=="peer_access_denied"&&admission.Calls==1&&dispatcher.PendingCount==0,
            "Revoked peer reached dispatcher registry or execution queue");
        if(!typeof(NodeCommandsController).IsDefined(typeof(RequireCurrentAccountAttribute),true))
            throw new Exception("Command endpoints lack live account boundary");
        Console.WriteLine("Distributed revocation smoke passed (real middleware HTTP, current role check, revocation/outage, pre-dispatch peer denial)");
    }

    private sealed class FixtureHub:Microsoft.AspNetCore.SignalR.Hub<IAgentClient> { }
}
