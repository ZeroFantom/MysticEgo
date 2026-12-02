using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Configuration;
using Models.Autorization.Security;

namespace MysticEgo.Distributed;

/// <summary>Apply the public RSA ring to the existing node bearer scheme without replacing its
/// issuer, audience, lifetime, claim mapping or authentication events. Never load a signing key.</summary>
public static class NodeJwtTrust
{
    public static void Configure(IServiceCollection services,IConfiguration configuration)
    {
        var options=new JwtOptions();
        configuration.GetSection("Authorization:Jwt").Bind(options);
        var manifestPath=configuration["Node:JwtPublicTrustManifestPath"];
        var rootPath=configuration["Node:JwtTrustProvisionerPublicKeyPath"];
        var cachePath=configuration["Node:JwtSignedTrustCachePath"];
        var remote=!string.IsNullOrWhiteSpace(rootPath)||!string.IsNullOrWhiteSpace(cachePath);
        if(!options.EnableKeyRing)
        {
            if(!string.IsNullOrWhiteSpace(manifestPath)||remote)
                throw new InvalidOperationException("Public trust manifest requires enabled RSA key ring");
            return;
        }
        if(!string.IsNullOrWhiteSpace(options.PrivateKeyPath))
            throw new InvalidOperationException("Resource node must not hold an Auth signing key");
        // Validate configuration before starting the node.
        var trust=JwtSigningKeys.ValidationParameters(options);
        if(remote)
        {
            if(!string.IsNullOrWhiteSpace(manifestPath)||string.IsNullOrWhiteSpace(rootPath)||string.IsNullOrWhiteSpace(cachePath)||
               !Path.IsPathFullyQualified(rootPath))
                throw new InvalidOperationException("Invalid or conflicting signed trust configuration");
            var origin=LiveAccountSession.Endpoint(configuration["Node:AuthUrl"]??"");
            var endpoint=new Uri(origin,"/api/auth/trust/publication");
            var signed=new SignedPublicTrust(File.ReadAllText(rootPath),options.Issuer,options.Audience,cachePath);
            trust.IssuerSigningKeyResolver=(_,_,kid,_)=>signed.Resolve(kid);
            services.AddHttpClient("mysticego-public-trust",client=>client.Timeout=TimeSpan.FromSeconds(5))
                .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
            services.AddHostedService(sp=>new PublicTrustPuller(signed,sp.GetRequiredService<IHttpClientFactory>(),endpoint,
                sp.GetRequiredService<ILogger<PublicTrustPuller>>()));
        }
        else if(!string.IsNullOrWhiteSpace(manifestPath))
        {
            var manifest=new RsaPublicTrustManifest(manifestPath);
            trust.IssuerSigningKeyResolver=(_,_,kid,_)=>manifest.Resolve(kid);
        }
        services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme,
            bearer=>Apply(bearer,trust));
    }

    public static void Apply(JwtBearerOptions bearer,TokenValidationParameters trust)
    {
        var current=bearer.TokenValidationParameters;
        // Do not silently compose with another dynamic trust source or signature override.
        if(!string.IsNullOrWhiteSpace(bearer.Authority)||bearer.ConfigurationManager is not null||
           current.SignatureValidator is not null||current.SignatureValidatorUsingConfiguration is not null||
           current.IssuerSigningKeyResolverUsingConfiguration is not null||
           current.IssuerSigningKeyResolver is not null)
            throw new InvalidOperationException("Conflicting node bearer trust configuration");
        if(trust.IssuerSigningKeyResolver is null||!current.ValidateIssuer||!current.ValidateAudience||
           !current.ValidateLifetime||!current.ValidateIssuerSigningKey)
            throw new InvalidOperationException("Node RSA ring requires existing issuer, audience, lifetime and signing key validation");
        current.IssuerSigningKey=null;
        current.IssuerSigningKeys=null;
        current.IssuerSigningKeyResolver=trust.IssuerSigningKeyResolver;
        current.TryAllIssuerSigningKeys=false;
        current.ValidAlgorithms=[SecurityAlgorithms.RsaSha256];
        current.RequireSignedTokens=true;
        current.RequireExpirationTime=true;
    }
}
