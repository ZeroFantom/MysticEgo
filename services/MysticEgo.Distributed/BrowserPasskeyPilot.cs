using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace MysticEgo.Distributed;

/// <summary>Local HTTPS WebAuthn login transport only, never a public Auth proxy.</summary>
public static class BrowserPasskeyPilot
{
    public const string CookieName="__Host-MysticEgoPasskeyChallenge";
    public sealed record BeginRequest(string Login);
    public sealed record CompleteRequest(JsonElement Assertion,string? Code);
    private static CookieOptions Options()=>new(){Secure=true,HttpOnly=true,SameSite=SameSiteMode.Strict,
        Path="/",IsEssential=true,MaxAge=TimeSpan.FromMinutes(2)};
    public static bool Map(WebApplication app,NodeOptions node,string? origin)
    {
        if(!app.Configuration.GetValue<bool>("BrowserSession:PasskeyPilot:Enabled"))return false;
        if(!app.Environment.IsDevelopment()||!BrowserMfaPilot.IsLocalOrigin(origin)||
            new Uri(origin!).Host!="localhost"||!BrowserMfaPilot.IsLocalAuth(node.AuthUrl))
            throw new InvalidOperationException("Browser Passkey pilot requires local HTTPS localhost and loopback Auth");
        app.MapPost("/api/auth/browser/passkey/begin",(HttpContext c,IHttpClientFactory clients)=>
            Handle(c,clients,node.AuthUrl,origin,"begin")).AllowAnonymous();
        app.MapPost("/api/auth/browser/passkey/complete",(HttpContext c,IHttpClientFactory clients)=>
            Handle(c,clients,node.AuthUrl,origin,"complete")).AllowAnonymous();
        app.MapPost("/api/auth/browser/passkey/cancel",(HttpContext c,IHttpClientFactory clients)=>
            Handle(c,clients,node.AuthUrl,origin,"cancel")).AllowAnonymous();
        app.MapGet("/api/auth/browser/passkey/manage/list",(HttpContext c,IHttpClientFactory clients)=>
            Manage(c,clients,node.AuthUrl,origin,"list")).RequireAuthorization();
        app.MapPost("/api/auth/browser/passkey/manage/begin",(HttpContext c,IHttpClientFactory clients)=>
            Manage(c,clients,node.AuthUrl,origin,"begin")).RequireAuthorization();
        app.MapPost("/api/auth/browser/passkey/manage/complete",(HttpContext c,IHttpClientFactory clients)=>
            Manage(c,clients,node.AuthUrl,origin,"complete")).RequireAuthorization();
        app.MapPost("/api/auth/browser/passkey/manage/revoke",(HttpContext c,IHttpClientFactory clients)=>
            Manage(c,clients,node.AuthUrl,origin,"revoke")).RequireAuthorization();
        return true;
    }

    public static async Task Manage(HttpContext c,IHttpClientFactory clients,string auth,string? origin,string action)
    {
        c.Response.Headers.CacheControl="no-store";
        if(!BrowserMfaPilot.Available(c,origin,true)||!BrowserMfaPilot.IsLocalAuth(auth)||new Uri(origin!).Host!="localhost"||
            action is not ("list" or "begin" or "complete" or "revoke"))
        {c.Response.StatusCode=404;return;}
        if(c.Request.Headers["X-Mystic-Browser"].ToString()!="1"||
            (action!="list"&&(!BrowserSessionGateway.OriginAllowed(origin,c.Request.Headers.Origin.ToString(),c.Request.Host.Value)||!c.Request.HasJsonContentType())))
        {c.Response.StatusCode=403;return;}
        if(c.Request.Headers.Authorization.Count!=1||!System.Net.Http.Headers.AuthenticationHeaderValue.TryParse(c.Request.Headers.Authorization.ToString(),out var bearer)||
            bearer.Scheme!="Bearer"||string.IsNullOrEmpty(bearer.Parameter))
        {c.Response.StatusCode=401;return;}
        if(c.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is {IsReadOnly:false} size)
            size.MaxRequestBodySize=action=="complete"?73728:4096;
        using var timer=CancellationTokenSource.CreateLinkedTokenSource(c.RequestAborted);
        timer.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            using var client=clients.CreateClient("mysticego-browser-mfa-pilot");
            using var request=new HttpRequestMessage(action=="list"?HttpMethod.Get:HttpMethod.Post,
                auth.TrimEnd('/')+"/api/auth/passkey/manage/"+action);
            request.Headers.Authorization=bearer;
            if(action!="list")
            {
                request.Content=new StreamContent(c.Request.Body);
                request.Content.Headers.ContentType=new("application/json");
            }
            using var result=await client.SendAsync(request,timer.Token);
            c.Response.StatusCode=(int)result.StatusCode;
            if(!result.IsSuccessStatusCode||result.StatusCode==System.Net.HttpStatusCode.NoContent)return;
            c.Response.ContentType="application/json";
            await result.Content.CopyToAsync(c.Response.Body,timer.Token);
        }
        catch(Exception ex) when(ex is HttpRequestException||ex is OperationCanceledException&&!c.RequestAborted.IsCancellationRequested)
        {if(!c.Response.HasStarted)c.Response.StatusCode=502;}
    }
    public static async Task Handle(HttpContext c,IHttpClientFactory clients,string auth,string? origin,string action)
    {
        c.Response.Headers.CacheControl="no-store";
        if(!BrowserMfaPilot.Available(c,origin,true)||!BrowserMfaPilot.IsLocalAuth(auth)||
            new Uri(origin!).Host!="localhost"){c.Response.StatusCode=404;return;}
        if(!BrowserSessionGateway.OriginAllowed(origin,c.Request.Headers.Origin.ToString(),c.Request.Host.Value)||
            c.Request.Headers["X-Mystic-Browser"].ToString()!="1"||!c.Request.HasJsonContentType())
        {c.Response.StatusCode=403;return;}
        if(c.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is {IsReadOnly:false} size)
            size.MaxRequestBodySize=73728;
        foreach(var name in new[]{CookieName,BrowserMfaPilot.ChallengeCookie,BrowserSessionGateway.CookieName})
            if(c.Request.Headers.Cookie.ToString().Split(';',StringSplitOptions.TrimEntries)
                .Count(v=>v.StartsWith(name+"=",StringComparison.Ordinal))>1)
            {c.Response.StatusCode=400;return;}
        if(action=="cancel"){c.Response.Cookies.Delete(CookieName,Options());c.Response.StatusCode=204;return;}
        if(c.Request.Cookies.ContainsKey(BrowserSessionGateway.CookieName)||c.Request.Cookies.ContainsKey(BrowserMfaPilot.ChallengeCookie))
        {c.Response.StatusCode=409;return;}
        using var timer=CancellationTokenSource.CreateLinkedTokenSource(c.RequestAborted);
        timer.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            object body;
            if(action=="begin")
            {
                if(c.Request.Cookies.ContainsKey(CookieName)){c.Response.StatusCode=409;return;}
                var input=await c.Request.ReadFromJsonAsync<BeginRequest>(cancellationToken:timer.Token);
                if(input?.Login is not {Length:>0 and <=160}){c.Response.StatusCode=400;return;}
                body=new{login=input.Login};
            }
            else if(action=="complete")
            {
                if(!Guid.TryParseExact(c.Request.Cookies[CookieName],"D",out var challenge)||challenge==Guid.Empty)
                {c.Response.StatusCode=401;return;}
                var input=await c.Request.ReadFromJsonAsync<CompleteRequest>(cancellationToken:timer.Token);
                if(input is null||input.Assertion.ValueKind!=JsonValueKind.Object||input.Assertion.GetRawText().Length>65536||
                    input.Code is not null&&(input.Code.Length!=6||!input.Code.All(char.IsAsciiDigit)))
                {c.Response.StatusCode=400;return;}
                body=new{challenge,assertion=input.Assertion,code=input.Code};
                // A completion is single use; retry needs a new ceremony after cooldown.
                c.Response.Cookies.Delete(CookieName,Options());
            }
            else{c.Response.StatusCode=404;return;}
            using var client=clients.CreateClient("mysticego-browser-mfa-pilot");
            using var request=new HttpRequestMessage(HttpMethod.Post,auth.TrimEnd('/')+"/api/auth/passkey/login/"+action);
            request.Content=JsonContent.Create(body);
            using var response=await client.SendAsync(request,timer.Token);
            if(!response.IsSuccessStatusCode){c.Response.StatusCode=(int)response.StatusCode;return;}
            var data=JsonNode.Parse(await response.Content.ReadAsStringAsync(timer.Token)) as JsonObject;
            if(action=="begin")
            {
                if(data?["challenge"] is not JsonValue v||!v.TryGetValue<string>(out var secret)||
                    !Guid.TryParseExact(secret,"D",out var id)||id==Guid.Empty||data["options"] is not JsonObject options||
                    options["rpId"]?.GetValue<string>()!="localhost"||options["userVerification"]?.GetValue<string>()!="required"||
                    data.ContainsKey("accessToken")||data.ContainsKey("refreshToken"))
                {c.Response.StatusCode=502;return;}
                c.Response.Cookies.Append(CookieName,id.ToString("D"),Options());
                await c.Response.WriteAsJsonAsync(new{options,expiresInSeconds=120},timer.Token);return;
            }
            if(data?["refreshToken"] is not JsonValue value||!value.TryGetValue<string>(out var refresh)||
                string.IsNullOrEmpty(refresh)||refresh.Length>500||data["accessToken"] is not JsonValue access||
                !access.TryGetValue<string>(out var jwt)||string.IsNullOrEmpty(jwt))
            {c.Response.StatusCode=502;return;}
            c.Response.Cookies.Append(BrowserSessionGateway.CookieName,refresh,BrowserSessionGateway.Options());
            data.Remove("refreshToken");
            await c.Response.WriteAsJsonAsync(data,timer.Token);
        }
        catch(Exception ex) when(ex is HttpRequestException or JsonException or InvalidOperationException||
            ex is OperationCanceledException&&!c.RequestAborted.IsCancellationRequested)
        {if(!c.Response.HasStarted)c.Response.StatusCode=502;}
    }
}
