using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Models.Autorization.Security;
using Models.Autorization.Services;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra;

// Only a dedicated local workload key; no account or topology token is exchanged for service access.
public sealed record IdentityOperationsView(string Mode,string WebhookBacklog,string StaleWebhookBacklog,
    string UnreconciledEvidence,string ProviderHealth,string WorkerHealth);

public sealed class IdentityOperationsClient
{
    public const string Audience="mysticego.service.identity-operations",Scope="identity.operations.read";
    public const string HttpClientName="mysticego-identity-operations";
    private readonly IHttpClientFactory clients;
    private readonly Uri auth;
    private readonly string issuer,keyPath;
    private readonly Guid identity;

    public IdentityOperationsClient(IHttpClientFactory clients,IConfiguration config)
    {
        this.clients=clients;
        var url=config["Node:AuthUrl"];
        if(!BrowserMfaPilot.IsLocalAuth(url)||!Guid.TryParse(config["IdentityOperations:WorkloadId"],out identity)||identity==Guid.Empty)
            throw new InvalidOperationException("Invalid local identity operations workload");
        auth=new Uri(url!);
        issuer=config["Authorization:Jwt:Issuer"]??"MysticEgo";
        keyPath=config["IdentityOperations:PrivateKeyPath"]??"";
        if(!Path.IsPathFullyQualified(keyPath)||issuer.Length is <1 or >256||
            issuer.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '.' or '_' or '-' or ':')))
            throw new InvalidOperationException("Invalid identity operations key configuration");
    }

    private static async Task<JsonDocument> ReadBounded(HttpResponseMessage response,int max,CancellationToken ct)
    {
        if(response.StatusCode!=HttpStatusCode.OK||response.Content.Headers.ContentType?.MediaType!="application/json"||
            response.Content.Headers.ContentLength>max)throw new InvalidOperationException("Unexpected operations response");
        await using var stream=await response.Content.ReadAsStreamAsync(ct);
        var bytes=new byte[max+1];var count=0;
        while(count<bytes.Length)
        {
            var n=await stream.ReadAsync(bytes.AsMemory(count),ct);
            if(n==0)break;
            count+=n;
        }
        if(count>max)throw new InvalidOperationException("Oversized operations response");
        return JsonDocument.Parse(bytes.AsMemory(0,count),new JsonDocumentOptions{MaxDepth=3});
    }

    public async Task<LiveSessionResult> CheckAccountAsync(string? authorization,CancellationToken ct)
    {
        using var client=clients.CreateClient(HttpClientName);
        return await LiveAccountSession.CheckAsync(client,new Uri(auth,"/api/auth/sessions/validate"),authorization,ct);
    }

    private async Task<string> Exchange(HttpClient client,CancellationToken ct)
    {
        var proof=new WorkloadProof(identity,Guid.NewGuid(),DateTimeOffset.UtcNow.ToUnixTimeSeconds(),Audience,Scope,"");
        using(var key=RSA.Create())
        {
            // Path is local configuration only. No PEM or private key content leaves this process.
            var info=new FileInfo(keyPath);
            if(info.Length is <1 or >32768)throw new InvalidOperationException("Invalid workload key size");
            key.ImportFromPem(await File.ReadAllTextAsync(keyPath,ct));
            if(key.KeySize<2048)throw new InvalidOperationException("Invalid workload key");
            proof=proof with{Signature=Convert.ToBase64String(key.SignData(WorkloadTrust.SigningInput(issuer,proof),
                HashAlgorithmName.SHA256,RSASignaturePadding.Pss))};
        }
        using var request=new HttpRequestMessage(HttpMethod.Post,new Uri(auth,"/api/auth/workloads/token"))
            {Content=JsonContent.Create(proof)};
        using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,ct);
        using var json=await ReadBounded(response,32768,ct);
        var root=json.RootElement;
        if(root.ValueKind!=JsonValueKind.Object||root.EnumerateObject().Count()!=2||
            !root.TryGetProperty("accessToken",out var token)||token.ValueKind!=JsonValueKind.String||
            token.GetString() is not {Length:>0 and <=16384} value||
            value.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '.' or '-' or '_'))||
            !root.TryGetProperty("expiresAt",out var expires)||expires.ValueKind!=JsonValueKind.String||
            !expires.TryGetDateTimeOffset(out var end)||end<=DateTimeOffset.UtcNow||end>DateTimeOffset.UtcNow.AddSeconds(125))
            throw new InvalidOperationException("Invalid workload exchange response");
        return value;
    }

    public static IdentityOperationsView? Parse(JsonElement root)
    {
        if(root.ValueKind!=JsonValueKind.Object||root.EnumerateObject().Count()!=6)return null;
        string? Read(string name)=>root.TryGetProperty(name,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString():null;
        static bool Band(string? s)=>s is "none" or "1-9" or "10-99" or "100+";
        var backlog=Read("webhookBacklog");var stale=Read("staleWebhookBacklog");var evidence=Read("unreconciledEvidence");
        if(Read("mode")!="diagnostic-pilot"||!Band(backlog)||!Band(stale)||!Band(evidence)||
            Read("providerHealth")!="not-configured"||Read("workerHealth")!="not-configured")return null;
        return new("diagnostic-pilot",backlog!,stale!,evidence!,"not-configured","not-configured");
    }

    public Task<IdentityOperationsView?> ReadAsync(CancellationToken ct)=>
        ReadCore("/api/auth/workloads/identity-operations/status",1024,Parse,ct);
    public Task<IdentityMetricsSnapshot?> ReadMetricsAsync(CancellationToken ct)=>
        ReadCore("/api/auth/workloads/identity-operations/metrics",8192,IdentityMetricsContract.Parse,ct);

    private async Task<T?> ReadCore<T>(string route,int max,Func<JsonElement,T?> parse,CancellationToken ct) where T:class
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(8));
        try
        {
            using var client=clients.CreateClient(HttpClientName);
            // No persistent or cached token; each explicit read uses a fresh signed proof.
            var token=await Exchange(client,timeout.Token);
            using var request=new HttpRequestMessage(HttpMethod.Get,new Uri(auth,route));
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
            using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
            using var json=await ReadBounded(response,max,timeout.Token);
            return parse(json.RootElement);
        }
        catch(Exception ex) when(ex is HttpRequestException or IOException or InvalidOperationException or
            CryptographicException or UnauthorizedAccessException or ArgumentException or JsonException||
            ex is OperationCanceledException&&!ct.IsCancellationRequested)
        {return null;}
    }
}
