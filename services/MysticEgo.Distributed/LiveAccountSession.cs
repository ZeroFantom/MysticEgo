using System.Globalization;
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
        string? authorization,CancellationToken ct) =>
        (await CheckWithRetryAfterAsync(client,endpoint,authorization,ct)).Result;

    // Preserve the established authorization result for other callers. Only the HTTP
    // account boundary needs the bounded advisory delay, never an automatic retry.
    internal static async Task<(LiveSessionResult Result,int? RetryAfterSeconds)> CheckWithRetryAfterAsync(
        HttpClient client,Uri endpoint,string? authorization,CancellationToken ct)
    {
        if(string.IsNullOrWhiteSpace(authorization)||authorization.Length>16384||
           !AuthenticationHeaderValue.TryParse(authorization,out var header)||
           !header.Scheme.Equals("Bearer",StringComparison.OrdinalIgnoreCase)||
           string.IsNullOrWhiteSpace(header.Parameter)||header.Parameter.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '-' or '_' or '.')))
            return (LiveSessionResult.Rejected,null);
        using var request=new HttpRequestMessage(HttpMethod.Get,endpoint);
        request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",header.Parameter);
        request.Headers.CacheControl=new CacheControlHeaderValue{NoCache=true,NoStore=true};
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(3));
        try
        {
            using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
            var final=response.RequestMessage?.RequestUri;
            if(final is not null&&final!=endpoint)return (LiveSessionResult.Unavailable,null);
            var result=response.StatusCode switch
            {
                HttpStatusCode.NoContent=>LiveSessionResult.Active,
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden=>LiveSessionResult.Rejected,
                _=>LiveSessionResult.Unavailable
            };
            // Auth publishes a delay in seconds. Accept one bounded value only from the
            // exact configured endpoint on 429/503. Do not copy raw headers or HTTP dates.
            int? retryAfter=null;
            if(final==endpoint&&(response.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.ServiceUnavailable)&&
               response.Headers.NonValidated.TryGetValues("Retry-After",out var values)&&values.Count==1&&
               int.TryParse(values.First(),NumberStyles.None,CultureInfo.InvariantCulture,out var seconds)&&seconds is >=1 and <=300)
                retryAfter=seconds;
            return (result,retryAfter);
        }
        catch(HttpRequestException){return (LiveSessionResult.Unavailable,null);}
        catch(OperationCanceledException) when(!ct.IsCancellationRequested){return (LiveSessionResult.Unavailable,null);}
    }
}
