using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Models.Autorization.Security;
using System.Net;

namespace MysticEgo.Distributed;

/// <summary>Fetches only signed public metadata from the provisioned HTTPS Auth origin.</summary>
public sealed class PublicTrustPuller(SignedPublicTrust trust,IHttpClientFactory clients,Uri endpoint,
    ILogger<PublicTrustPuller> log):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while(!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var deadline=CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                deadline.CancelAfter(TimeSpan.FromSeconds(5));
                using var client=clients.CreateClient("mysticego-public-trust");
                using var response=await client.GetAsync(endpoint,HttpCompletionOption.ResponseHeadersRead,deadline.Token);
                if(response.StatusCode!=HttpStatusCode.OK)throw new HttpRequestException("Trust publication unavailable");
                if(response.Content.Headers.ContentLength>SignedPublicTrust.MaxPackageBytes)
                    throw new InvalidOperationException("Trust package too large");
                await using var stream=await response.Content.ReadAsStreamAsync(deadline.Token);
                using var bytes=new MemoryStream();
                var buffer=new byte[4096];
                int count;
                while((count=await stream.ReadAsync(buffer.AsMemory(),deadline.Token))!=0)
                {
                    if(bytes.Length+count>SignedPublicTrust.MaxPackageBytes)
                        throw new InvalidOperationException("Trust package too large");
                    bytes.Write(buffer,0,count);
                }
                trust.Accept(bytes.ToArray());
                log.LogDebug("auth.trust.publication.accepted");
            }
            catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested){break;}
            catch(Exception ex) when(ex is HttpRequestException or IOException or OperationCanceledException or
                UnauthorizedAccessException or InvalidOperationException or System.Text.Json.JsonException or
                System.Security.Cryptography.CryptographicException or ArgumentException or FormatException or OverflowException)
            {
                // No URL, body, signature, token or local path in logs.
                log.LogWarning("auth.trust.publication.unavailable {FailureType}",ex.GetType().Name);
            }
            try {await Task.Delay(TimeSpan.FromSeconds(15+Random.Shared.Next(5)),stoppingToken);}
            catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested){break;}
        }
    }
}
