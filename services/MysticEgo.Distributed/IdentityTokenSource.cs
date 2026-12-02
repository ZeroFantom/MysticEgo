using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace MysticEgo.Distributed;

/// <summary>Device credential exchange against a provisioned Auth origin.
/// The factory never follows redirects or sends the secret through a proxy.
/// A cached credential is not an authorization decision; live peer checks remain mandatory.</summary>
public sealed class IdentityTokenSource
{
    public const string ClientName="mysticego-identity-exchange";
    private readonly NodeOptions options;
    private readonly IHttpClientFactory http;
    private readonly IOptionsMonitor<JwtBearerOptions>? trust;
    private readonly SemaphoreSlim gate=new(1,1);
    private IssuedToken? cached;
    public IdentityTokenSource(NodeOptions options,IHttpClientFactory http,ILogger<IdentityTokenSource> log,
        IOptionsMonitor<JwtBearerOptions>? trust=null)
    {this.options=options;this.http=http;this.trust=trust;}

    public static void Register(IServiceCollection services)
    {
        services.AddHttpClient(ClientName,client=>
        {
            client.Timeout=TimeSpan.FromSeconds(8);
            client.MaxResponseContentBufferSize=32768;
        }).ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler
            {AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
        services.AddSingleton<IdentityTokenSource>();
    }

    private bool Strict=>options.RequireExecutionAuthority||options.RequireFreshPeerAdmission;
    public static Uri Endpoint(NodeOptions options)
    {
        if(options.RequireExecutionAuthority||options.RequireFreshPeerAdmission)
            return new Uri(LiveAccountSession.Endpoint(options.AuthUrl),"/api/identities/token");
        if(!Uri.TryCreate(options.AuthUrl,UriKind.Absolute,out var origin)||
            string.IsNullOrEmpty(origin.Host)||origin.UserInfo.Length!=0||origin.Query.Length!=0||origin.Fragment.Length!=0||
            origin.AbsolutePath!="/"||
            (origin.Scheme!=Uri.UriSchemeHttps&&
                !(origin.Scheme==Uri.UriSchemeHttp&&(origin.IsLoopback||options.AllowInsecureTestHttp))))
            throw new InvalidOperationException("Invalid configured Auth origin.");
        return new Uri(origin,"/api/identities/token");
    }

    private string Kind=>options.Kind switch
    {
        NodeKind.Agent=>"agent",NodeKind.Local=>"local",NodeKind.Global=>"global",
        NodeKind.Orchestra=>"orchestra",NodeKind.AuditOrchestra=>"audit",
        _=>throw new InvalidOperationException("Invalid node identity kind.")
    };

    private bool Valid(IssuedToken? issued,Guid id,DateTimeOffset now)
    {
        if(issued is null||issued.IdentityId!=id||issued.Kind!=Kind||
            issued.AccessToken is not {Length:>0 and <=16384}||
            issued.AccessToken.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '-' or '_' or '.'))||
            issued.ExpiresAt<=now||issued.ExpiresAt>now.AddMinutes(11))return false;
        if(!Strict)return true;
        // Reuse the same configured public-key resolver as the resource node.
        // No key download from JWT headers, HMAC fallback or custom signature verification.
        if(trust is null)return false;
        var parameters=trust.Get(JwtBearerDefaults.AuthenticationScheme).TokenValidationParameters.Clone();
        if(parameters.IssuerSigningKeyResolver is null||parameters.SignatureValidator is not null||
            parameters.SignatureValidatorUsingConfiguration is not null||
            parameters.IssuerSigningKeyResolverUsingConfiguration is not null)return false;
        parameters.ValidateIssuer=true;parameters.ValidateAudience=true;
        parameters.ValidateLifetime=true;parameters.ValidateIssuerSigningKey=true;
        parameters.RequireSignedTokens=true;parameters.RequireExpirationTime=true;
        parameters.ValidAlgorithms=[SecurityAlgorithms.RsaSha256];
        parameters.IgnoreTrailingSlashWhenValidatingAudience=false;
        parameters.TryAllIssuerSigningKeys=false;
        var resolver=parameters.IssuerSigningKeyResolver;
        parameters.IssuerSigningKey=null;parameters.IssuerSigningKeys=null;
        parameters.IssuerSigningKeyResolver=(raw,jwt,kid,p)=>string.IsNullOrEmpty(kid)
            ?Array.Empty<SecurityKey>():resolver(raw,jwt,kid,p);
        var principal=new JwtSecurityTokenHandler{MapInboundClaims=false}
            .ValidateToken(issued.AccessToken,parameters,out var validated);
        if(validated is not JwtSecurityToken token||token.Audiences.Count()!=1||
            Math.Abs((token.ValidTo-issued.ExpiresAt.UtcDateTime).TotalSeconds)>1)return false;
        string? One(string type)
        {
            var values=principal.FindAll(type).ToArray();
            return values.Length==1?values[0].Value:null;
        }
        var expected=id.ToString("D");
        return One("token_use")=="device"&&One("identity_id")==expected&&One("sub")==expected&&
            One(ClaimTypes.NameIdentifier)==expected&&One("identity_kind")==Kind&&One(ClaimTypes.Role)==Kind&&
            !principal.HasClaim(x=>x.Type is "role" or "roles" or "role_code" or "permission" or "scope" or
                "mystic_session" or "workload_key_id" or "workload_key_revision");
    }

    public async Task<string> GetAsync(CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try
        {
            if(!Guid.TryParse(options.IdentityId,out var id)||id==Guid.Empty||string.IsNullOrWhiteSpace(options.IdentitySecret))
                throw new InvalidOperationException("Node identity is not provisioned.");
            var endpoint=Endpoint(options);
            var now=DateTimeOffset.UtcNow;
            // Revalidate cached strict credentials against the current public trust ring.
            if(cached is { } current&&current.ExpiresAt>now.AddSeconds(45)&&Valid(current,id,now))
                return current.AccessToken;
            cached=null;
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(8));
            using var client=http.CreateClient(ClientName);
            using var request=new HttpRequestMessage(HttpMethod.Post,endpoint)
            {Content=JsonContent.Create(new{IdentityId=id,Secret=options.IdentitySecret})};
            request.Headers.CacheControl=new System.Net.Http.Headers.CacheControlHeaderValue{NoStore=true};
            using var response=await client.SendAsync(request,HttpCompletionOption.ResponseContentRead,timeout.Token);
            if(response.StatusCode!=HttpStatusCode.OK||response.RequestMessage?.RequestUri!=endpoint)
                throw new InvalidOperationException("Identity exchange denied or unconfirmed.");
            var issued=await response.Content.ReadFromJsonAsync<IssuedToken>(cancellationToken:timeout.Token);
            if(!Valid(issued,id,DateTimeOffset.UtcNow))throw new InvalidOperationException("Invalid identity exchange response.");
            cached=issued;
            return issued!.AccessToken;
        }
        catch(Exception ex) when(ex is HttpRequestException or JsonException or SecurityTokenException or ArgumentException or IOException||
            ex is OperationCanceledException&&!ct.IsCancellationRequested)
        {
            cached=null;
            throw new InvalidOperationException("Identity exchange unavailable or unconfirmed.");
        }
        finally{gate.Release();}
    }
    private sealed record IssuedToken(string AccessToken,DateTimeOffset ExpiresAt,Guid IdentityId,string Kind);
}
