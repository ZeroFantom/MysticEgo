using System.Net;
using System.Net.Http.Headers;

namespace MysticEgo.Distributed;

public enum LiveSessionResult { Active, Rejected, Unavailable }

/// <summary>Remote Auth session verification without a direct database connection.
/// Only a provisioned HTTPS Auth origin is trusted; the caller never controls the URL.</summary>
public static class LiveAccountSession
{
    /// <summary>Строит адрес проверки только из корневого HTTPS-адреса настроенного Auth без учётных данных и параметров.</summary>
    public static Uri? TrustedEndpoint(string authUrl)
    {
        if(!Uri.TryCreate(authUrl,UriKind.Absolute,out var origin)||
           origin.Scheme!=Uri.UriSchemeHttps||string.IsNullOrEmpty(origin.Host)||
           !string.IsNullOrEmpty(origin.UserInfo)||!string.IsNullOrEmpty(origin.Query)||
           !string.IsNullOrEmpty(origin.Fragment)||origin.AbsolutePath!="/")
            return null;
        return new Uri(origin,"/api/auth/sessions/validate");
    }

    public static Uri Endpoint(string authUrl) => TrustedEndpoint(authUrl) ??
        throw new InvalidOperationException("Live session validation requires a configured HTTPS Auth origin");

    public static async Task<LiveSessionResult> CheckAsync(HttpClient client,Uri endpoint,
        string? authorization,CancellationToken ct)
    {
        if(string.IsNullOrWhiteSpace(authorization)||authorization.Length>16384||
           !AuthenticationHeaderValue.TryParse(authorization,out var header)||
           !header.Scheme.Equals("Bearer",StringComparison.OrdinalIgnoreCase)||
           string.IsNullOrWhiteSpace(header.Parameter)||header.Parameter.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '-' or '_' or '.')))
            return LiveSessionResult.Rejected;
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
