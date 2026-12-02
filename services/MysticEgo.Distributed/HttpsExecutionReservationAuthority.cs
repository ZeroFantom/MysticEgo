using System.Net;
using System.Net.Http.Headers;
using Models.Commands.SignalR.Clients;
using Models.Commands.SignalR;

namespace MysticEgo.Distributed;

/// <summary>Client-side transport pilot. Server must authenticate the fixed installation
/// and authorize the execution against an independent dispatch record. Not a dispatch grant.
/// Never connect an agent directly to the independent PostgreSQL authority.</summary>
public sealed class HttpsExecutionReservationAuthority:IBoundExecutionReservationAuthority,IDisposable
{
    private readonly HttpClient client;
    private readonly bool ownsClient;
    private readonly Uri origin;
    private readonly Guid installation;
    private readonly Func<CancellationToken,Task<string>> tokenProvider;

    public HttpsExecutionReservationAuthority(string authorityUrl,Guid installation,
        Func<CancellationToken,Task<string>> tokenProvider)
        :this(authorityUrl,installation,tokenProvider,null){}

    // Testable transport; injected client must enforce the same TLS/no-redirect policy.
    public HttpsExecutionReservationAuthority(string authorityUrl,Guid installation,
        Func<CancellationToken,Task<string>> tokenProvider,HttpClient? transport)
    {
        origin=LiveAccountSession.Endpoint(authorityUrl);
        if(installation==Guid.Empty)throw new ArgumentException("Installation required.");
        this.installation=installation;
        this.tokenProvider=tokenProvider??throw new ArgumentNullException(nameof(tokenProvider));
        ownsClient=transport is null;
        client=transport??new HttpClient(new HttpClientHandler
            {AllowAutoRedirect=false,UseCookies=false,UseProxy=false}){Timeout=TimeSpan.FromSeconds(5)};
    }

    public Task<bool> TryConsumeAsync(Guid executionId,CancellationToken ct)=>Task.FromResult(false);
    public Task<bool> TryConsumeBoundAsync(Guid executionId,string digest,CancellationToken ct)
    {
        if(!ExecutionRequestBinding.ValidDigest(digest))throw new ArgumentException("Valid request digest required.");
        return SendAsync(executionId,"consume",digest,ct);
    }
    public Task<bool> TryCancelAsync(Guid executionId,CancellationToken ct)
        =>SendAsync(executionId,"cancel",null,ct);

    private async Task<bool> SendAsync(Guid executionId,string operation,string? digest,CancellationToken ct)
    {
        if(executionId==Guid.Empty)throw new ArgumentException("Execution ID required.");
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(3));
        try
        {
            var token=await tokenProvider(timeout.Token).WaitAsync(timeout.Token);
            if(string.IsNullOrEmpty(token)||token.Length>16384||
                token.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '-' or '_' or '.')))
                throw new InvalidOperationException("Execution authority credential invalid.");
            var endpoint=new Uri(origin,$"/api/v1/execution-authority/installations/{installation:D}/executions/{executionId:D}/{operation}");
            using var request=new HttpRequestMessage(HttpMethod.Post,endpoint);
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
            if(digest is not null)request.Headers.Add("X-Mystic-Execution-Digest",digest);
            request.Headers.CacheControl=new CacheControlHeaderValue{NoCache=true,NoStore=true};
            using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
            timeout.Token.ThrowIfCancellationRequested();
            if(response.RequestMessage?.RequestUri is Uri final&&final!=endpoint)
                throw new InvalidOperationException("Execution authority origin changed.");
            // 409 is exclusively an already-consumed ID, not a generic denial.
            // Every other response, including unauthorized, is unconfirmed.
            return response.StatusCode switch
            {
                HttpStatusCode.NoContent=>true,
                HttpStatusCode.Conflict=>false,
                _=>throw new InvalidOperationException("Execution reservation unconfirmed.")
            };
        }
        catch(HttpRequestException)
        {throw new InvalidOperationException("Execution reservation transport unavailable.");}
        catch(OperationCanceledException) when(!ct.IsCancellationRequested)
        {throw new InvalidOperationException("Execution reservation timed out; outcome unknown.");}
    }

    public void Dispose(){if(ownsClient)client.Dispose();}
}
