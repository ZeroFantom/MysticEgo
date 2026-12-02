using System.Net;
using System.Net.Http.Headers;

namespace MysticEgo.Distributed;

/// <summary>Dedicated fail-closed device check. Production transport disables redirects,
/// cookies and proxies. Never use a cached positive response as authorization.</summary>
public sealed class LiveDeviceValidation
{
    private readonly HttpClient client;
    private readonly Uri origin;
    public LiveDeviceValidation(HttpClient client,string authUrl)
    {
        this.client=client;
        origin=LiveAccountSession.Endpoint(authUrl);
    }

    public static HttpClient CreateClient()=>new(new HttpClientHandler
        {AllowAutoRedirect=false,UseCookies=false,UseProxy=false}){Timeout=TimeSpan.FromSeconds(5)};

    public async Task<LiveSessionResult> CheckAsync(Guid identity,string kind,string? authorization,CancellationToken ct)
    {
        if(identity==Guid.Empty||kind is not ("agent" or "local" or "global" or "audit" or "orchestra")||
            string.IsNullOrWhiteSpace(authorization)||authorization.Length>16384||
            !AuthenticationHeaderValue.TryParse(authorization,out var header)||
            !header.Scheme.Equals("Bearer",StringComparison.OrdinalIgnoreCase)||
            string.IsNullOrWhiteSpace(header.Parameter)||header.Parameter.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '-' or '_' or '.')))
            return LiveSessionResult.Rejected;
        var endpoint=new Uri(origin,$"/api/auth/devices/validate/{identity:D}/{kind}");
        using var request=new HttpRequestMessage(HttpMethod.Get,endpoint);
        request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",header.Parameter);
        request.Headers.CacheControl=new CacheControlHeaderValue{NoCache=true,NoStore=true};
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(3));
        try
        {
            using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
            if(response.RequestMessage?.RequestUri is Uri final&&final!=endpoint)return LiveSessionResult.Unavailable;
            return response.StatusCode switch
            {
                HttpStatusCode.NoContent=>LiveSessionResult.Active,
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden=>LiveSessionResult.Rejected,
                _=>LiveSessionResult.Unavailable
            };
        }
        catch(HttpRequestException){return LiveSessionResult.Unavailable;}
        catch(OperationCanceledException) when(!ct.IsCancellationRequested){return LiveSessionResult.Unavailable;}
    }
}
