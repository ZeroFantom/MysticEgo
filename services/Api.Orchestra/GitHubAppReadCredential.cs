using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace MysticEgo.Api.Orchestra;

/// <summary>Repository-scoped short-lived GitHub App credential; independent of the user's personal OAuth link.</summary>
public sealed class GitHubAppReadCredential(IHttpClientFactory clients,IConfiguration config)
{
    private readonly SemaphoreSlim gate=new(1,1);
    private string? cached;
    private DateTimeOffset expiry;
    private string? cachedKey;
    public bool Configured=>config.GetValue("PanelGitHub:App:Enabled",false);
    private static string Encode(byte[] bytes)=>Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');
    public async Task<string> Token(CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try {
            var app=config["PanelGitHub:App:Id"];
            var installation=config["PanelGitHub:App:InstallationId"];
            var pemPath=config["PanelGitHub:App:PrivateKeyPath"];
            var repositoryId=config["PanelGitHub:App:RepositoryId"];
            if(!long.TryParse(app,out var appId)||appId<=0||!long.TryParse(installation,out var installId)||installId<=0||
                !long.TryParse(repositoryId,out var repoId)||repoId<=0||string.IsNullOrWhiteSpace(pemPath)||!Path.IsPathFullyQualified(pemPath))
                throw new HttpRequestException("GitHub App configuration incomplete");
            var key=string.Join("|",app,installation,repositoryId,pemPath);
            var now=DateTimeOffset.UtcNow;
            if(cached is not null&&cachedKey==key&&expiry>now.AddMinutes(5))return cached;
            using var rsa=RSA.Create();
            try {rsa.ImportFromPem(await File.ReadAllTextAsync(pemPath,ct));}
            catch(Exception e) when(e is IOException or UnauthorizedAccessException or ArgumentException or CryptographicException)
            {throw new HttpRequestException("GitHub App key unavailable");}
            var header=Encode(Encoding.UTF8.GetBytes("{\"alg\":\"RS256\",\"typ\":\"JWT\"}"));
            var body=Encode(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(new {iat=now.AddSeconds(-60).ToUnixTimeSeconds(),exp=now.AddMinutes(8).ToUnixTimeSeconds(),iss=appId.ToString(System.Globalization.CultureInfo.InvariantCulture)}));
            var unsigned=header+"."+body;
            var jwt=unsigned+"."+Encode(rsa.SignData(Encoding.ASCII.GetBytes(unsigned),HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1));
            using var client=clients.CreateClient("panel-github");
            using var request=new HttpRequestMessage(HttpMethod.Post,$"https://api.github.com/app/installations/{installId}/access_tokens");
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",jwt);
            request.Content=JsonContent.Create(new {repository_ids=new[]{repoId},permissions=new {contents="read"}});
            using var response=await client.SendAsync(request,ct);
            response.EnsureSuccessStatusCode();
            var data=JsonNode.Parse(await response.Content.ReadAsStringAsync(ct)) as JsonObject;
            var token=data?["token"]?.ToString();
            if(string.IsNullOrWhiteSpace(token)||!DateTimeOffset.TryParse(data?["expires_at"]?.ToString(),out var expires)||expires<=now.AddMinutes(5))
                throw new HttpRequestException("Invalid GitHub App credential response");
            cached=token;expiry=expires;cachedKey=key;
            return token;
        } finally {gate.Release();}
    }
}
