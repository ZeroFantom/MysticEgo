using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace MysticEgo.Distributed;

// Development-only read-only relay. Not an enrollment, eligibility or generic Auth proxy.
public static class BrowserKycStatusPilot
{
    public static bool Map(WebApplication app,NodeOptions node,string? origin)
    {
        if(!app.Configuration.GetValue<bool>("BrowserSession:KycStatusPilot:Enabled"))return false;
        if(!app.Environment.IsDevelopment()||!BrowserMfaPilot.IsLocalOrigin(origin)||!BrowserMfaPilot.IsLocalAuth(node.AuthUrl))
            throw new InvalidOperationException("Browser KYC status pilot requires local HTTPS Development and literal loopback Auth");
        app.MapGet("/api/auth/browser/kyc/status",(HttpContext c,IHttpClientFactory clients)=>
            Handle(c,clients,node.AuthUrl,origin)).RequireAuthorization();
        return true;
    }

    public static async Task Handle(HttpContext c,IHttpClientFactory clients,string auth,string? origin)
    {
        c.Response.Headers.CacheControl="no-store";
        c.Response.Headers.Pragma="no-cache";
        if(!BrowserMfaPilot.Available(c,origin,true)||!BrowserMfaPilot.IsLocalAuth(auth))
        {c.Response.StatusCode=404;return;}
        if(!HttpMethods.IsGet(c.Request.Method)||c.Request.QueryString.HasValue||
            c.Request.ContentLength is >0||c.Request.Headers.ContainsKey("Transfer-Encoding"))
        {c.Response.StatusCode=400;return;}
        if(c.Request.Headers["X-Mystic-Browser"].ToString()!="1"||
            (c.Request.Headers.ContainsKey("Origin")&&!BrowserSessionGateway.OriginAllowed(origin,c.Request.Headers.Origin.ToString(),c.Request.Host.Value))||
            (c.Request.Headers.ContainsKey("Sec-Fetch-Site")&&c.Request.Headers["Sec-Fetch-Site"].ToString()!="same-origin"))
        {c.Response.StatusCode=403;return;}
        if(c.Request.Headers.Authorization.Count!=1||!AuthenticationHeaderValue.TryParse(c.Request.Headers.Authorization.ToString(),out var bearer)||
            !string.Equals(bearer.Scheme,"Bearer",StringComparison.OrdinalIgnoreCase)||string.IsNullOrWhiteSpace(bearer.Parameter)||
            bearer.Parameter.Length>8192)
        {c.Response.StatusCode=401;return;}
        using var timer=CancellationTokenSource.CreateLinkedTokenSource(c.RequestAborted);
        timer.CancelAfter(TimeSpan.FromSeconds(8));
        try
        {
            using var client=clients.CreateClient("mysticego-browser-mfa-pilot");
            using var request=new HttpRequestMessage(HttpMethod.Get,auth.TrimEnd('/')+"/api/auth/kyc/status");
            request.Headers.Authorization=bearer;
            using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timer.Token);
            if(response.StatusCode!=HttpStatusCode.OK)
            {
                c.Response.StatusCode=response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or
                    HttpStatusCode.NotFound or HttpStatusCode.TooManyRequests?(int)response.StatusCode:502;
                return;
            }
            if(response.Content.Headers.ContentType?.MediaType!="application/json"||response.Content.Headers.ContentLength is >1024)
            {c.Response.StatusCode=502;return;}
            await using var stream=await response.Content.ReadAsStreamAsync(timer.Token);
            var buffer=new byte[1025];var count=0;
            while(count<buffer.Length)
            {
                var n=await stream.ReadAsync(buffer.AsMemory(count),timer.Token);
                if(n==0)break;
                count+=n;
            }
            if(count>1024){c.Response.StatusCode=502;return;}
            using var json=JsonDocument.Parse(buffer.AsMemory(0,count),new JsonDocumentOptions{MaxDepth=3});
            var root=json.RootElement;
            if(root.ValueKind!=JsonValueKind.Object||root.EnumerateObject().Count()!=2||
                !root.TryGetProperty("state",out var state)||state.ValueKind!=JsonValueKind.String||
                !root.TryGetProperty("verificationAvailable",out var available)||available.ValueKind!=JsonValueKind.False)
            {c.Response.StatusCode=502;return;}
            var status=state.GetString();
            if(status is not ("not-started" or "pending" or "needs-review" or "recorded-verified" or "rejected" or "expired" or "revoked"))
            {c.Response.StatusCode=502;return;}
            await c.Response.WriteAsJsonAsync(new{state=status,verificationAvailable=false},timer.Token);
        }
        catch(Exception ex) when(ex is HttpRequestException or JsonException or IOException or InvalidOperationException||
            ex is OperationCanceledException&&!c.RequestAborted.IsCancellationRequested)
        {if(!c.Response.HasStarted)c.Response.StatusCode=502;}
    }
}
