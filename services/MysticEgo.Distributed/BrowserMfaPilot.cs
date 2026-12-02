using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace MysticEgo.Distributed;

/// <summary>Local HTTPS browser test adapter only. Never forwards the local Auth pilot publicly.</summary>
public static class BrowserMfaPilot
{
    public const string ChallengeCookie="__Host-MysticEgoMfaChallenge";
    public sealed record BeginRequest(string Login,string Password);
    public sealed record CompleteRequest(string Code);
    public static bool IsLocalOrigin(string? origin)
        =>Uri.TryCreate(origin,UriKind.Absolute,out var u)&&u.Scheme=="https"&&
          (u.Host=="localhost"||u.Host=="127.0.0.1")&&
          BrowserSessionGateway.OriginAllowed(origin,u.GetLeftPart(UriPartial.Authority),u.Authority);

    public static bool IsLocalAuth(string? auth)
        =>Uri.TryCreate(auth,UriKind.Absolute,out var u)&&u.Scheme=="http"&&u.Host=="127.0.0.1"&&
          u.UserInfo.Length==0&&u.AbsolutePath=="/"&&u.Query.Length==0&&u.Fragment.Length==0;

    private static bool Local(HttpContext c,string? origin)
        =>c.Request.IsHttps&&c.Connection.RemoteIpAddress is { } ip&&IPAddress.IsLoopback(ip)&&
          IsLocalOrigin(origin)&&BrowserSessionGateway.OriginAllowed(origin,origin?.TrimEnd('/'),c.Request.Host.Value)&&
          !c.Request.Headers.ContainsKey("Forwarded")&&
          !c.Request.Headers.Keys.Any(k=>k.StartsWith("X-Forwarded-",StringComparison.OrdinalIgnoreCase)||
              k.StartsWith("X-Original-",StringComparison.OrdinalIgnoreCase));

    public static bool Available(HttpContext c,string? origin,bool enabled)=>enabled&&Local(c,origin);
    public static bool ValidChallenge(string? value)=>value is {Length:64}&&
        value.All(c=>c is >= '0' and <= '9' or >= 'A' and <= 'F');
    private static CookieOptions ChallengeOptions()=>new(){Secure=true,HttpOnly=true,SameSite=SameSiteMode.Strict,
        Path="/",IsEssential=true,MaxAge=TimeSpan.FromMinutes(5)};

    public static bool Map(WebApplication app,NodeOptions node,string? origin)
    {
        if(!app.Configuration.GetValue<bool>("BrowserSession:MfaPilot:Enabled"))return false;
        if(!app.Environment.IsDevelopment()||!IsLocalOrigin(origin)||!IsLocalAuth(node.AuthUrl))
            throw new InvalidOperationException("Browser MFA pilot requires local HTTPS Development and literal loopback Auth");
        app.MapPost("/api/auth/browser/mfa/begin",(HttpContext c,IHttpClientFactory clients)=>
            Handle(c,clients,node.AuthUrl,origin,"begin")).AllowAnonymous();
        app.MapPost("/api/auth/browser/mfa/complete",(HttpContext c,IHttpClientFactory clients)=>
            Handle(c,clients,node.AuthUrl,origin,"complete")).AllowAnonymous();
        app.MapPost("/api/auth/browser/mfa/cancel",(HttpContext c,IHttpClientFactory clients)=>
            Handle(c,clients,node.AuthUrl,origin,"cancel")).AllowAnonymous();
        return true;
    }

    public static async Task Handle(HttpContext c,IHttpClientFactory clients,string auth,string? origin,string action)
    {
        c.Response.Headers.CacheControl="no-store";
        if(!Local(c,origin)||!IsLocalAuth(auth)){c.Response.StatusCode=404;return;}
        if(!BrowserSessionGateway.OriginAllowed(origin,c.Request.Headers.Origin.ToString(),c.Request.Host.Value)||
            c.Request.Headers["X-Mystic-Browser"].ToString()!="1"||!c.Request.HasJsonContentType())
        {c.Response.StatusCode=403;return;}
        if(c.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is {IsReadOnly:false} size)
            size.MaxRequestBodySize=4096;
        foreach(var name in new[]{ChallengeCookie,BrowserSessionGateway.CookieName})
            if(c.Request.Headers.Cookie.ToString().Split(';',StringSplitOptions.TrimEntries)
                .Count(v=>v.StartsWith(name+"=",StringComparison.Ordinal))>1)
            {c.Response.StatusCode=400;return;}
        if(action=="cancel")
        {c.Response.Cookies.Delete(ChallengeCookie,ChallengeOptions());c.Response.StatusCode=204;return;}
        // Do not replace an existing host-wide session or pending browser challenge.
        if(c.Request.Cookies.ContainsKey(BrowserSessionGateway.CookieName)||c.Request.Cookies.ContainsKey(BrowserPasskeyPilot.CookieName))
        {c.Response.StatusCode=409;return;}
        var challenge=c.Request.Cookies[ChallengeCookie];
        using var timer=CancellationTokenSource.CreateLinkedTokenSource(c.RequestAborted);
        timer.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            object body;
            if(action=="begin")
            {
                if(c.Request.Cookies.ContainsKey(ChallengeCookie)){c.Response.StatusCode=409;return;}
                var input=await c.Request.ReadFromJsonAsync<BeginRequest>(cancellationToken:timer.Token);
                if(input?.Login is not {Length:>0 and <=160}||input.Password is not {Length:>0 and <=1024})
                {c.Response.StatusCode=400;return;}
                body=new{login=input.Login,password=input.Password};
            }
            else if(action=="complete")
            {
                if(!ValidChallenge(challenge)){c.Response.StatusCode=401;return;}
                var input=await c.Request.ReadFromJsonAsync<CompleteRequest>(cancellationToken:timer.Token);
                if(input?.Code is not {Length:6}||!input.Code.All(char.IsAsciiDigit))
                {c.Response.StatusCode=400;return;}
                body=new{challenge,code=input.Code};
            }
            else{c.Response.StatusCode=404;return;}
            using var client=clients.CreateClient("mysticego-browser-mfa-pilot");
            using var request=new HttpRequestMessage(HttpMethod.Post,auth.TrimEnd('/')+"/api/auth/mfa/login/"+action);
            request.Content=JsonContent.Create(body);
            // Never forward browser cookies, Origin, Authorization or user-controlled routing headers.
            using var response=await client.SendAsync(request,timer.Token);
            if(!response.IsSuccessStatusCode){c.Response.StatusCode=(int)response.StatusCode;return;}
            var data=JsonNode.Parse(await response.Content.ReadAsStringAsync(timer.Token)) as JsonObject;
            if(action=="begin")
            {
                if(data?["challenge"] is not JsonValue v||!v.TryGetValue<string>(out var secret)||!ValidChallenge(secret)||
                    data.ContainsKey("accessToken")||data.ContainsKey("refreshToken"))
                {c.Response.StatusCode=502;return;}
                c.Response.Cookies.Append(ChallengeCookie,secret,ChallengeOptions());
                await c.Response.WriteAsJsonAsync(new{mfaRequired=true,expiresInSeconds=300},timer.Token);
                return;
            }
            if(data?["refreshToken"] is not JsonValue value||!value.TryGetValue<string>(out var refresh)||
                string.IsNullOrEmpty(refresh)||refresh.Length>500||
                data["accessToken"] is not JsonValue access||!access.TryGetValue<string>(out var jwt)||string.IsNullOrEmpty(jwt))
            {c.Response.StatusCode=502;return;}
            c.Response.Cookies.Delete(ChallengeCookie,ChallengeOptions());
            c.Response.Cookies.Append(BrowserSessionGateway.CookieName,refresh,BrowserSessionGateway.Options());
            data.Remove("refreshToken");
            await c.Response.WriteAsJsonAsync(data,timer.Token);
        }
        catch(Exception ex) when(ex is HttpRequestException or JsonException or InvalidOperationException||
            ex is OperationCanceledException&&!c.RequestAborted.IsCancellationRequested)
        {if(!c.Response.HasStarted)c.Response.StatusCode=502;}
    }
}
