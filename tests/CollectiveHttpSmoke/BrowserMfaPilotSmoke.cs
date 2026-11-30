using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MysticEgo.Distributed;

internal static class BrowserMfaPilotSmoke
{
    private sealed class Stub(Func<HttpRequestMessage,HttpResponseMessage> respond):HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
            =>Task.FromResult(respond(request));
    }
    private sealed class Factory(HttpClient client):IHttpClientFactory
    {
        public HttpClient CreateClient(string name)=>client;
    }
    public static async Task Run()
    {
        const string origin="https://localhost:7443",auth="http://127.0.0.1:5400";
        var challenge=new string('A',64);
        using var services=new ServiceCollection().BuildServiceProvider();
        DefaultHttpContext Context(string json,string? cookie=null)
        {
            var c=new DefaultHttpContext{RequestServices=services};
            c.Connection.RemoteIpAddress=IPAddress.Loopback;
            c.Request.Scheme="https";c.Request.Host=new HostString("localhost",7443);
            c.Request.Method="POST";c.Request.ContentType="application/json";
            c.Request.Headers.Origin=origin;c.Request.Headers["X-Mystic-Browser"]="1";
            if(cookie is not null)c.Request.Headers.Cookie=cookie;
            c.Request.Body=new MemoryStream(Encoding.UTF8.GetBytes(json));
            c.Response.Body=new MemoryStream();
            return c;
        }
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        string Body(DefaultHttpContext c)=>Encoding.UTF8.GetString(((MemoryStream)c.Response.Body).ToArray());
        var calls=0;
        HttpResponseMessage Reply(HttpRequestMessage r)
        {
            calls++;
            Require(r.RequestUri!.Host=="127.0.0.1"&&!r.Headers.Contains("Origin")&&!r.Headers.Contains("Cookie"),"Unexpected browser credentials forwarded");
            var body=r.Content!.ReadAsStringAsync().GetAwaiter().GetResult();
            if(r.RequestUri.AbsolutePath.EndsWith("/begin"))
                return new(HttpStatusCode.OK){Content=JsonContent.Create(new{challenge,expiresInSeconds=300})};
            Require(body.Contains(challenge),"Challenge cookie not used");
            return new(HttpStatusCode.OK){Content=JsonContent.Create(new{accessToken="fixture-access",refreshToken="fixture-refresh",expiresAt=DateTime.UtcNow.AddMinutes(15)})};
        }
        Task Invoke(DefaultHttpContext c,string action)
            =>BrowserMfaPilot.Handle(c,new Factory(new HttpClient(new Stub(Reply))),auth,origin,action);
        Require(BrowserMfaPilot.IsLocalOrigin(origin)&&BrowserMfaPilot.IsLocalAuth(auth)&&
            !BrowserMfaPilot.IsLocalOrigin("https://example.invalid")&&!BrowserMfaPilot.IsLocalAuth("http://localhost:5400"),"Pilot origin policy");
        var bad=Context("{}");bad.Request.Headers.Origin="https://foreign.invalid";
        await Invoke(bad,"begin");Require(bad.Response.StatusCode==403&&calls==0,"Foreign origin reached Auth");
        var remote=Context("{}");remote.Connection.RemoteIpAddress=IPAddress.Parse("192.0.2.1");
        await Invoke(remote,"begin");Require(remote.Response.StatusCode==404&&calls==0,"Remote browser reached pilot");
        var begin=Context("{\"login\":\"fixture\",\"password\":\"fixture\"}");
        await Invoke(begin,"begin");
        var cookies=begin.Response.Headers.SetCookie.ToString();
        Require(begin.Response.StatusCode==200&&cookies.Contains(BrowserMfaPilot.ChallengeCookie+"="+challenge)&&
            cookies.Contains("httponly",StringComparison.OrdinalIgnoreCase)&&cookies.Contains("secure",StringComparison.OrdinalIgnoreCase)&&
            !cookies.Contains(BrowserSessionGateway.CookieName)&&!Body(begin).Contains(challenge)&&!Body(begin).Contains("accessToken"),"Begin leaked challenge or issued session");
        var missing=Context("{\"code\":\"123456\"}");
        await Invoke(missing,"complete");Require(missing.Response.StatusCode==401&&calls==1,"Missing challenge forwarded");
        var complete=Context("{\"code\":\"123456\"}",BrowserMfaPilot.ChallengeCookie+"="+challenge);
        await Invoke(complete,"complete");
        Require(complete.Response.StatusCode==200&&complete.Response.Headers.SetCookie.ToString().Contains(BrowserSessionGateway.CookieName+"=fixture-refresh")&&
            Body(complete).Contains("fixture-access")&&!Body(complete).Contains("fixture-refresh"),"Refresh token not confined to cookie");
        var conflict=Context("{\"code\":\"123456\"}",BrowserSessionGateway.CookieName+"=existing; "+BrowserMfaPilot.ChallengeCookie+"="+challenge);
        await Invoke(conflict,"complete");Require(conflict.Response.StatusCode==409&&calls==2,"Existing account replaced");
        var cancel=Context("{}",BrowserMfaPilot.ChallengeCookie+"="+challenge);
        await Invoke(cancel,"cancel");Require(cancel.Response.StatusCode==204&&calls==2,"Cancel contacted Auth");
        Console.WriteLine("Browser MFA pilot smoke passed (local HTTPS/origin, challenge cookie, refresh isolation and account switch protection)");
    }
}
