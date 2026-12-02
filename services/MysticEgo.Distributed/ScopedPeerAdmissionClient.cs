using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Security;

namespace MysticEgo.Distributed;

/// <summary>Opt-in scoped credential source for the existing Orchestra peer-admission operation.
/// Private keys are local; no legacy secret or user token is sent on this route.</summary>
public sealed class ScopedPeerAdmissionClient
{
    public const string Audience="mysticego.service.orchestra";
    public const string Scope="managed.peers.verify";
    private readonly IHttpClientFactory clients;
    private readonly Uri auth,central;
    private readonly Guid own;
    private readonly string issuer,keyPath;
    private readonly string? certificateThumbprint;
    private readonly bool requireCertificateBound;
    private readonly SemaphoreSlim gate=new(1,1);
    private WorkloadAccess? cached;

    public ScopedPeerAdmissionClient(IHttpClientFactory clients,NodeOptions node,IConfiguration config)
    {
        this.clients=clients;
        if(!node.Managed||!Guid.TryParse(node.IdentityId,out own)||own==Guid.Empty)
            throw new InvalidOperationException("Scoped peer admission requires a managed node identity");
        auth=new Uri(LiveAccountSession.Endpoint(node.AuthUrl),"/api/auth/workloads/token");
        central=LiveAccountSession.Endpoint(node.OrchestraUrl??"");
        issuer=config["Authorization:Jwt:Issuer"]??"MysticEgo";
        keyPath=config["Node:WorkloadPrivateKeyPath"]??"";
        if(!Path.IsPathFullyQualified(keyPath)||issuer.Length is <1 or >256||
           issuer.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '.' or '_' or '-' or ':')))
            throw new InvalidOperationException("Invalid workload key configuration");
        using var key=ReadKey();
        requireCertificateBound=config.GetValue<bool>("Node:RequireCertificateBoundWorkload");
        using var certificate=LoadCertificate(config);
        certificateThumbprint=certificate is null?null:WorkloadCertificateBinding.Thumbprint(certificate);
        if(requireCertificateBound&&certificateThumbprint is null)
            throw new InvalidOperationException("Certificate-bound workload requires a client certificate");
    }

    private RSA ReadKey()
    {
        var key=RSA.Create();
        try
        {
            key.ImportFromPem(File.ReadAllText(keyPath));
            if(key.KeySize<2048)throw new InvalidOperationException("Workload RSA key too small");
            var parameters=key.ExportParameters(true);
            // Confirm private material exists, then erase exported copies.
            foreach(var value in new[]{parameters.D,parameters.P,parameters.Q,parameters.DP,parameters.DQ,parameters.InverseQ})
                if(value is not null)CryptographicOperations.ZeroMemory(value);
            return key;
        }
        catch{key.Dispose();throw;}
    }

    private async Task<string> Token(CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var now=DateTime.UtcNow;
            if(cached is { } existing&&existing.ExpiresAt>now.AddSeconds(20))return existing.AccessToken;
            var proof=new WorkloadProof(own,Guid.NewGuid(),DateTimeOffset.UtcNow.ToUnixTimeSeconds(),Audience,Scope,"");
            using(var key=ReadKey())
                proof=proof with {Signature=Convert.ToBase64String(key.SignData(WorkloadTrust.SigningInput(issuer,proof),
                    HashAlgorithmName.SHA256,RSASignaturePadding.Pss))};
            using var client=clients.CreateClient("mysticego-scoped-peer");
            using var exchange=new HttpRequestMessage(HttpMethod.Post,auth){Content=JsonContent.Create(proof)};
            exchange.Headers.CacheControl=new CacheControlHeaderValue{NoStore=true,NoCache=true};
            using var response=await client.SendAsync(exchange,HttpCompletionOption.ResponseContentRead,ct);
            if(response.StatusCode!=HttpStatusCode.OK||response.RequestMessage?.RequestUri!=auth)throw new HttpRequestException("Workload exchange rejected");
            var issued=await response.Content.ReadFromJsonAsync<WorkloadAccess>(cancellationToken:ct);
            now=DateTime.UtcNow;
            if(issued is null||issued.AccessToken is not {Length:>0 and <=16384}||
               issued.AccessToken.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '.' or '-' or '_'))||
               issued.ExpiresAt.Kind!=DateTimeKind.Utc||issued.ExpiresAt<=now||issued.ExpiresAt>now.AddMinutes(2).AddSeconds(5)||
               !WorkloadCertificateBinding.TryRead(issued.AccessToken,out var bound)||
               bound is not null&&bound!=certificateThumbprint||requireCertificateBound&&bound is null)
                throw new InvalidOperationException("Invalid workload exchange response");
            cached=issued;
            return issued.AccessToken;
        }
        finally{gate.Release();}
    }

    public async Task<bool> Allow(Guid agent,CancellationToken ct)
    {
        if(agent==Guid.Empty)return false;
        try
        {
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(TimeSpan.FromSeconds(8));
            var token=await Token(deadline.Token);
            using var request=new HttpRequestMessage(HttpMethod.Get,
                new Uri(central,$"/api/v1/managed/peers/scoped/{own:D}/{agent:D}"));
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
            request.Headers.CacheControl=new CacheControlHeaderValue{NoCache=true,NoStore=true};
            using var client=clients.CreateClient("mysticego-scoped-peer");
            using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,deadline.Token);
            return response.StatusCode==HttpStatusCode.NoContent&&response.RequestMessage?.RequestUri==request.RequestUri;
        }
        catch(Exception ex) when(ex is HttpRequestException or IOException or InvalidOperationException or
            CryptographicException or UnauthorizedAccessException or ArgumentException or System.Text.Json.JsonException||
            ex is OperationCanceledException&&!ct.IsCancellationRequested)
        {return false;}
    }

    private static X509Certificate2? LoadCertificate(IConfiguration config)
    {
        var cert=config["Node:WorkloadClientCertificatePath"];
        var key=config["Node:WorkloadClientCertificateKeyPath"];
        if(string.IsNullOrWhiteSpace(cert)&&string.IsNullOrWhiteSpace(key))return null;
        if(string.IsNullOrWhiteSpace(cert)||string.IsNullOrWhiteSpace(key)||!Path.IsPathFullyQualified(cert)||!Path.IsPathFullyQualified(key))
            throw new InvalidOperationException("Workload client certificate and key require absolute paths");
        var loaded=X509Certificate2.CreateFromPemFile(cert,key);
        if(!loaded.HasPrivateKey){loaded.Dispose();throw new InvalidOperationException("Workload client certificate requires private key");}
        return loaded;
    }

    public static void Register(IServiceCollection services,IConfiguration config)
    {
        if(!config.GetValue<bool>("Node:UseScopedPeerAdmission"))return;
        services.AddHttpClient("mysticego-scoped-peer",client=>
        {
            client.Timeout=TimeSpan.FromSeconds(5);
            client.MaxResponseContentBufferSize=32768;
        }).ConfigurePrimaryHttpMessageHandler(()=>
        {
            var handler=new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false};
            if(LoadCertificate(config) is { } certificate)handler.ClientCertificates.Add(certificate);
            return handler;
        });
        services.AddSingleton<ScopedPeerAdmissionClient>();
    }
}
