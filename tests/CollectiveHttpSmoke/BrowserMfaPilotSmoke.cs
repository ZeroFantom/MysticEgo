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
        var passId=Guid.NewGuid();
        calls=0;
        HttpResponseMessage PassReply(HttpRequestMessage r)
        {
            calls++;
            Require(r.RequestUri!.Host=="127.0.0.1"&&!r.Headers.Contains("Origin")&&!r.Headers.Contains("Cookie"),"Passkey forwarded browser credentials");
            if(r.RequestUri.AbsolutePath.EndsWith("/begin"))
                return new(HttpStatusCode.OK){Content=JsonContent.Create(new{challenge=passId,expiresInSeconds=120,
                    options=new{rpId="localhost",userVerification="required",challenge="fixture-webauthn"}})};
            using var json=JsonDocument.Parse(r.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
            Require(json.RootElement.GetProperty("challenge").GetGuid()==passId&&
                json.RootElement.GetProperty("assertion").GetProperty("id").GetString()=="fixture",
                "Passkey upstream binding lost");
            return new(HttpStatusCode.OK){Content=JsonContent.Create(new{accessToken="fixture-access",refreshToken="fixture-refresh"})};
        }
        Task Pass(DefaultHttpContext c,string action)
            =>BrowserPasskeyPilot.Handle(c,new Factory(new HttpClient(new Stub(PassReply))),auth,origin,action);
        var passBad=Context("{}");passBad.Request.Headers.Origin="https://foreign.invalid";
        await Pass(passBad,"begin");Require(passBad.Response.StatusCode==403&&calls==0,"Foreign Passkey origin accepted");
        var passConflict=Context("{\"login\":\"fixture\"}",BrowserMfaPilot.ChallengeCookie+"="+challenge);
        await Pass(passConflict,"begin");Require(passConflict.Response.StatusCode==409&&calls==0,"Concurrent MFA mode accepted");
        var passBegin=Context("{\"login\":\"fixture\"}");
        await Pass(passBegin,"begin");
        var passCookies=passBegin.Response.Headers.SetCookie.ToString();
        Require(passBegin.Response.StatusCode==200&&passCookies.Contains(BrowserPasskeyPilot.CookieName+"="+passId.ToString("D"))&&
            passCookies.Contains("httponly",StringComparison.OrdinalIgnoreCase)&&passCookies.Contains("secure",StringComparison.OrdinalIgnoreCase)&&
            !Body(passBegin).Contains(passId.ToString("D"))&&Body(passBegin).Contains("fixture-webauthn")&&
            !Body(passBegin).Contains("accessToken"),"Passkey begin exposed session or ceremony ID");
        var passMissing=Context("{\"assertion\":{\"id\":\"fixture\"}}");
        await Pass(passMissing,"complete");Require(passMissing.Response.StatusCode==401&&calls==1,"Missing Passkey cookie accepted");
        var passComplete=Context("{\"assertion\":{\"id\":\"fixture\"}}",BrowserPasskeyPilot.CookieName+"="+passId.ToString("D"));
        await Pass(passComplete,"complete");
        Require(passComplete.Response.StatusCode==200&&passComplete.Response.Headers.SetCookie.ToString().Contains(BrowserSessionGateway.CookieName+"=fixture-refresh")&&
            Body(passComplete).Contains("fixture-access")&&!Body(passComplete).Contains("fixture-refresh"),"Passkey refresh token exposed");
        Console.WriteLine("Browser Passkey pilot smoke passed (exact origin, mode conflict, ceremony cookie and refresh isolation)");
        calls=0;
        var managementId=Guid.NewGuid();
        var credentialHash=new string('a',64);
        HttpResponseMessage ManageReply(HttpRequestMessage r)
        {
            calls++;
            Require(r.RequestUri!.Host=="127.0.0.1"&&r.RequestUri.Port==5400&&
                r.Headers.Authorization?.Scheme=="Bearer"&&r.Headers.Authorization.Parameter=="fixture-bearer"&&
                !r.Headers.Contains("Cookie")&&!r.Headers.Contains("Origin")&&!r.Headers.Contains("X-Mystic-Browser"),
                "Management forwarded unexpected credentials or host");
            const string prefix="/api/auth/passkey/manage/";
            Require(r.RequestUri.AbsolutePath.StartsWith(prefix,StringComparison.Ordinal)&&
                string.IsNullOrEmpty(r.RequestUri.Query),"Management forwarded unexpected path");
            var action=r.RequestUri.AbsolutePath[prefix.Length..];
            if(action=="list")
            {
                Require(r.Method==HttpMethod.Get&&r.Content is null,"Management list forwarded a body");
                return new(HttpStatusCode.OK){Content=JsonContent.Create(Array.Empty<object>())};
            }
            Require(r.Method==HttpMethod.Post&&r.Content?.Headers.ContentType?.MediaType=="application/json",
                "Management mutation forwarded unexpected method or media type");
            using var json=JsonDocument.Parse(r.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
            var root=json.RootElement;
            Require(root.GetProperty("password").GetString()=="fixture-password","Management lost password confirmation");
            switch(action)
            {
                case "begin":
                    Require(root.GetProperty("code").GetString()=="123456","Management lost TOTP step-up");
                    return new(HttpStatusCode.OK){Content=JsonContent.Create(new{challenge=managementId,expiresInSeconds=120,
                        options=new{rp=new{id="localhost"},authenticatorSelection=new{userVerification="required",residentKey="required"}}})};
                case "complete":
                    Require(root.GetProperty("challenge").GetGuid()==managementId&&
                        root.GetProperty("attestation").GetProperty("id").GetString()=="fixture","Management registration binding lost");
                    return new(HttpStatusCode.NoContent);
                case "revoke":
                    Require(root.GetProperty("credentialHash").GetString()==credentialHash,"Management revoke changed credential identity");
                    if(root.GetProperty("code").GetString()!="123456")
                        return new(HttpStatusCode.Unauthorized){Content=JsonContent.Create(new{detail="fixture-upstream-internal"})};
                    return new(HttpStatusCode.NoContent);
                default:throw new Exception("Unexpected management action");
            }
        }
        Task Manage(DefaultHttpContext c,string action)
            =>BrowserPasskeyPilot.Manage(c,new Factory(new HttpClient(new Stub(ManageReply))),auth,origin,action);
        DefaultHttpContext AuthorizedManagement(string json)
        {
            var c=Context(json,BrowserSessionGateway.CookieName+"=fixture-refresh");
            c.Request.Headers.Authorization="Bearer fixture-bearer";
            return c;
        }
        void RequireIsolated(DefaultHttpContext c)
        {
            Require(c.Response.Headers.CacheControl.ToString()=="no-store"&&
                !c.Response.Headers.ContainsKey("Set-Cookie")&&!Body(c).Contains("fixture-refresh"),
                "Management response changed browser session or lost cache policy");
        }
        var noBearer=Context("{}");await Manage(noBearer,"list");
        Require(noBearer.Response.StatusCode==401&&calls==0,"Management accepted missing bearer");
        var wrongBearer=AuthorizedManagement("{}");wrongBearer.Request.Headers.Authorization="Basic fixture-bearer";
        await Manage(wrongBearer,"list");Require(wrongBearer.Response.StatusCode==401&&calls==0,"Management accepted non-bearer authorization");
        var wrongOrigin=AuthorizedManagement("{}");wrongOrigin.Request.Headers.Origin="https://foreign.invalid";
        await Manage(wrongOrigin,"begin");Require(wrongOrigin.Response.StatusCode==403&&calls==0,"Management accepted foreign POST");
        var noOrigin=AuthorizedManagement("{}");noOrigin.Request.Headers.Remove("Origin");
        await Manage(noOrigin,"complete");Require(noOrigin.Response.StatusCode==403&&calls==0,"Management accepted POST without origin");
        var noHeader=AuthorizedManagement("{}");noHeader.Request.Headers.Remove("X-Mystic-Browser");
        await Manage(noHeader,"revoke");Require(noHeader.Response.StatusCode==403&&calls==0,"Management accepted missing browser header");
        var wrongType=AuthorizedManagement("{}");wrongType.Request.ContentType="text/plain";
        await Manage(wrongType,"begin");Require(wrongType.Response.StatusCode==403&&calls==0,"Management accepted non-JSON mutation");
        var remoteManagement=AuthorizedManagement("{}");remoteManagement.Connection.RemoteIpAddress=IPAddress.Parse("192.0.2.1");
        await Manage(remoteManagement,"begin");Require(remoteManagement.Response.StatusCode==404&&calls==0,"Remote management reached Auth");
        var unknown=AuthorizedManagement("{}");await Manage(unknown,"unknown");
        Require(unknown.Response.StatusCode==404&&calls==0,"Unknown management action reached Auth");
        var ownList=AuthorizedManagement("{}");ownList.Request.Method="GET";
        await Manage(ownList,"list");
        Require(ownList.Response.StatusCode==200&&calls==1&&Body(ownList)=="[]","Management list relay failed");
        RequireIsolated(ownList);
        var managementBegin=AuthorizedManagement(JsonSerializer.Serialize(new{password="fixture-password",code="123456"}));
        await Manage(managementBegin,"begin");
        using(var response=JsonDocument.Parse(Body(managementBegin)))
        {
            Require(managementBegin.Response.StatusCode==200&&calls==2&&
                response.RootElement.GetProperty("challenge").GetGuid()==managementId&&
                response.RootElement.GetProperty("expiresInSeconds").GetInt32()==120&&
                !response.RootElement.TryGetProperty("accessToken",out _)&&!response.RootElement.TryGetProperty("refreshToken",out _),
                "Management begin response contract changed");
        }
        RequireIsolated(managementBegin);
        var managementComplete=AuthorizedManagement(JsonSerializer.Serialize(new{challenge=managementId,password="fixture-password",attestation=new{id="fixture"}}));
        await Manage(managementComplete,"complete");
        Require(managementComplete.Response.StatusCode==204&&calls==3&&Body(managementComplete)=="","Management completion relay failed");
        RequireIsolated(managementComplete);
        var deniedRevoke=AuthorizedManagement(JsonSerializer.Serialize(new{credentialHash,password="fixture-password",code="000000"}));
        await Manage(deniedRevoke,"revoke");
        Require(deniedRevoke.Response.StatusCode==401&&calls==4&&Body(deniedRevoke)=="","Management leaked upstream error or swallowed rejection");
        RequireIsolated(deniedRevoke);
        var managementRevoke=AuthorizedManagement(JsonSerializer.Serialize(new{credentialHash,password="fixture-password",code="123456"}));
        await Manage(managementRevoke,"revoke");
        Require(managementRevoke.Response.StatusCode==204&&calls==5&&Body(managementRevoke)=="","Management revocation relay failed");
        RequireIsolated(managementRevoke);
        Console.WriteLine("Browser Passkey management smoke passed (all four operations, fixed path, bearer, origin, no cookie forwarding, no error leakage)");
        calls=0;
        var kycPayload="{\"state\":\"recorded-verified\",\"verificationAvailable\":false}";
        var kycCode=HttpStatusCode.OK;
        HttpResponseMessage KycReply(HttpRequestMessage r)
        {
            calls++;
            Require(r.Method==HttpMethod.Get&&r.RequestUri!.AbsoluteUri==auth+"/api/auth/kyc/status"&&
                r.Headers.Authorization?.Parameter=="fixture-bearer"&&r.Content is null&&
                !r.Headers.Contains("Cookie")&&!r.Headers.Contains("Origin")&&!r.Headers.Contains("X-Mystic-Browser"),
                "KYC relay forwarded unexpected route or credentials");
            return new(kycCode){Content=new StringContent(kycPayload,Encoding.UTF8,"application/json")};
        }
        DefaultHttpContext KycContext()
        {
            var c=AuthorizedManagement("");
            c.Request.Method="GET";
            c.Request.Headers["Sec-Fetch-Site"]="same-origin";
            return c;
        }
        async Task Kyc(DefaultHttpContext c)
        {
            using var client=new HttpClient(new Stub(KycReply));
            await BrowserKycStatusPilot.Handle(c,new Factory(client),auth,origin);
        }
        var kycBad=KycContext();kycBad.Request.Headers.Authorization="Basic fixture-bearer";
        await Kyc(kycBad);Require(kycBad.Response.StatusCode==401&&calls==0,"KYC accepted non-bearer");
        kycBad=KycContext();kycBad.Request.Headers.Origin="https://foreign.invalid";
        await Kyc(kycBad);Require(kycBad.Response.StatusCode==403&&calls==0,"KYC accepted foreign origin");
        kycBad=KycContext();kycBad.Request.Headers["Sec-Fetch-Site"]="cross-site";
        await Kyc(kycBad);Require(kycBad.Response.StatusCode==403&&calls==0,"KYC accepted cross-site");
        kycBad=KycContext();kycBad.Request.Headers.Remove("X-Mystic-Browser");
        await Kyc(kycBad);Require(kycBad.Response.StatusCode==403&&calls==0,"KYC accepted missing browser header");
        kycBad=KycContext();kycBad.Request.QueryString=new QueryString("?userId=foreign");
        await Kyc(kycBad);Require(kycBad.Response.StatusCode==400&&calls==0,"KYC accepted selector");
        kycBad=KycContext();kycBad.Connection.RemoteIpAddress=IPAddress.Parse("192.0.2.1");
        await Kyc(kycBad);Require(kycBad.Response.StatusCode==404&&calls==0,"KYC accepted remote request");
        kycBad=KycContext();kycBad.Request.Headers["X-Forwarded-Host"]="foreign.invalid";
        await Kyc(kycBad);Require(kycBad.Response.StatusCode==404&&calls==0,"KYC accepted forwarded request");
        var kycOk=KycContext();await Kyc(kycOk);
        using(var response=JsonDocument.Parse(Body(kycOk)))
            Require(kycOk.Response.StatusCode==200&&calls==1&&response.RootElement.EnumerateObject().Count()==2&&
                response.RootElement.GetProperty("state").GetString()=="recorded-verified"&&
                !response.RootElement.GetProperty("verificationAvailable").GetBoolean(),"KYC status response invalid");
        RequireIsolated(kycOk);
        foreach(var payload in new[]{"{\"state\":\"verified\",\"verificationAvailable\":false}",
            "{\"state\":\"pending\",\"verificationAvailable\":true}",
            "{\"state\":\"pending\",\"verificationAvailable\":false,\"personId\":\"secret\"}",
            "{\"state\":\"pending\",\"state\":\"revoked\"}",new string('x',1025),"not-json"})
        {
            kycPayload=payload;
            kycBad=KycContext();await Kyc(kycBad);
            Require(kycBad.Response.StatusCode==502&&Body(kycBad)=="","KYC leaked invalid upstream response");
        }
        kycCode=HttpStatusCode.Unauthorized;kycPayload="{\"detail\":\"secret\"}";
        kycBad=KycContext();await Kyc(kycBad);
        Require(kycBad.Response.StatusCode==401&&Body(kycBad)=="","KYC leaked upstream denial");
        Console.WriteLine("Browser KYC status smoke passed (local read-only relay, fixed route, strict response and no leakage)");

    }
}
