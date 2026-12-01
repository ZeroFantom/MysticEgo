using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using MysticEgo.Distributed;

internal static class UiAccountBindingSmoke
{
    private sealed class Capture:HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();Calls++;
            if(req.RequestUri?.AbsoluteUri!="http://127.0.0.1:1247/auth-bound/api/v1/ui/ui_targets"||
               req.Headers.Authorization?.Parameter!="fixture-local-secret-000000000000000000"||
               !req.Headers.TryGetValues("X-Mystic-Account-Bearer",out var values)||
               values.Single()!="Bearer fixture.account.signature"||req.Headers.Contains("Cookie")||
               req.Headers.Contains("X-Forwarded-For"))
                throw new Exception("UI bound transport mismatch");
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent("{\"fixture\":true}",Encoding.UTF8,"application/json")});
        }
    }

    private sealed class Factory(Capture capture):IHttpClientFactory
    {
        public HttpClient CreateClient(string name)=>name=="mysticego-local-ui"?new HttpClient(capture,false):throw new Exception("Unexpected client");
    }

    public static async Task Run()
    {
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["UiAutomation:Enabled"]="true",["UiAutomation:RequireAuthBinding"]="true",
            ["Node:RequireLiveAccountSession"]="true",["UiAutomation:LocalToken"]="fixture-local-secret-000000000000000000"
        }).Build();
        var capture=new Capture();var accessor=new HttpContextAccessor();
        var bridge=new UiAutomationBridge(config,new Factory(capture),accessor);
        using var args=JsonDocument.Parse("{}");
        await bridge.CallAsync("ui_targets",args.RootElement,default);
        if(capture.Calls!=0)throw new Exception("Missing context forwarded");
        var context=new DefaultHttpContext();accessor.HttpContext=context;
        try
        {
            context.Connection.RemoteIpAddress=IPAddress.Loopback;
            context.Request.Headers.Authorization="Bearer fixture.account.signature";
            context.Request.Headers["X-Mystic-Account-Bearer"]="Bearer forged.header.value";
            context.User=new ClaimsPrincipal(new ClaimsIdentity(new[]{new Claim("mystic_session",Guid.NewGuid().ToString("D"))},"fixture"));
            await bridge.CallAsync("ui_targets",args.RootElement,default);
            if(capture.Calls!=1)throw new Exception("Current account not forwarded");
            context.Request.Headers["X-Forwarded-Proto"]="https";
            await bridge.CallAsync("ui_targets",args.RootElement,default);
            context.Request.Headers.Remove("X-Forwarded-Proto");
            context.Connection.RemoteIpAddress=IPAddress.Parse("192.0.2.1");
            await bridge.CallAsync("ui_targets",args.RootElement,default);
            context.Connection.RemoteIpAddress=IPAddress.Loopback;
            context.User=new ClaimsPrincipal(new ClaimsIdentity(new[]{new Claim("mystic_session",Guid.NewGuid().ToString("D")),
                new Claim("token_use","device")},"fixture"));
            await bridge.CallAsync("ui_targets",args.RootElement,default);
            if(capture.Calls!=1)throw new Exception("Invalid account or transport forwarded");
        }
        finally{accessor.HttpContext=null;}
        Console.WriteLine("UI Auth binding bridge smoke passed (fixed loopback path and derived account bearer)");
    }
}
