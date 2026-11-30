using System.Security.Cryptography;
using System.Text;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Configuration;
namespace Models.Autorization.Security;
/// <summary>Auth holds RSA private key, other services only distribute public keys.</summary>
public static class JwtSigningKeys
{
    private static string Fingerprint(RSA rsa)=>Base64UrlEncoder.Encode(SHA256.HashData(rsa.ExportSubjectPublicKeyInfo()));

    private static RsaSecurityKey ReadPublic(string path,bool keyed)
        => ParsePublic(File.ReadAllText(path),keyed);

    public static RsaSecurityKey ParsePublic(string pem,bool keyed=true)
    {
        using var rsa=RSA.Create();
        if(keyed&&(!pem.Contains("-----BEGIN PUBLIC KEY-----",StringComparison.Ordinal)||pem.Contains("PRIVATE KEY",StringComparison.Ordinal)))
            throw new InvalidOperationException("Trust ring requires public SPKI PEM files");
        rsa.ImportFromPem(pem);
        if(keyed&&rsa.KeySize<2048)throw new InvalidOperationException("RSA trust key must have at least 2048 bits");
        return new RsaSecurityKey(rsa.ExportParameters(false)){KeyId=keyed?Fingerprint(rsa):null};
    }

    public static SecurityKey VerificationKey(JwtOptions opts)
    {
        if(!string.IsNullOrWhiteSpace(opts.PublicKeyPath))return ReadPublic(opts.PublicKeyPath,false);
        if(opts.EnableKeyRing)throw new InvalidOperationException("Trust ring requires an RSA public key");
        if(opts.SecretKey.Length>=32)return new SymmetricSecurityKey(Encoding.UTF8.GetBytes(opts.SecretKey));
        throw new InvalidOperationException("Требуется открытый ключ JWT или HMAC-ключ длиной от 32 символов");
    }

    public static TokenValidationParameters ValidationParameters(JwtOptions opts,bool validateLifetime=true)
    {
        var parameters=new TokenValidationParameters
        {
            ValidateIssuer=true,ValidIssuer=opts.Issuer,
            ValidateAudience=true,ValidAudience=opts.Audience,
            ValidateIssuerSigningKey=true,ValidateLifetime=validateLifetime,
            RequireSignedTokens=true,RequireExpirationTime=true,
            ClockSkew=TimeSpan.FromSeconds(opts.ClockSkewSeconds),
            ValidAlgorithms=[string.IsNullOrWhiteSpace(opts.PublicKeyPath)?SecurityAlgorithms.HmacSha256:SecurityAlgorithms.RsaSha256]
        };
        if(!opts.EnableKeyRing)
        {
            parameters.IssuerSigningKey=VerificationKey(opts);
            return parameters;
        }
        if(string.IsNullOrWhiteSpace(opts.PublicKeyPath)||opts.AdditionalPublicKeyPaths is null||
            opts.AdditionalPublicKeyPaths.Length>7||!string.IsNullOrEmpty(opts.SecretKey))
            throw new InvalidOperationException("Invalid RSA trust ring configuration");
        var keys=new Dictionary<string,SecurityKey>(StringComparer.Ordinal);
        foreach(var path in new[]{opts.PublicKeyPath}.Concat(opts.AdditionalPublicKeyPaths))
        {
            if(string.IsNullOrWhiteSpace(path))throw new InvalidOperationException("Missing RSA trust key path");
            var key=ReadPublic(path,true);
            if(!keys.TryAdd(key.KeyId,key))throw new InvalidOperationException("Duplicate RSA trust key");
        }
        SecurityKey? legacy=null;
        if(!string.IsNullOrWhiteSpace(opts.LegacyUnkeyedPublicKeyPath))
        {
            var key=ReadPublic(opts.LegacyUnkeyedPublicKeyPath,true);
            if(!keys.TryGetValue(key.KeyId,out legacy))throw new InvalidOperationException("Legacy key must be in the trust ring");
        }
        parameters.TryAllIssuerSigningKeys=false;
        parameters.IssuerSigningKeyResolver=(_,_,kid,_)=>string.IsNullOrEmpty(kid)
            ? (legacy is null?Array.Empty<SecurityKey>():new[]{legacy})
            : (keys.TryGetValue(kid,out var match)?new[]{match}:Array.Empty<SecurityKey>());
        return parameters;
    }

    public static SigningCredentials SigningKey(JwtOptions opts)
    {
        if(!string.IsNullOrWhiteSpace(opts.PrivateKeyPath))
        {
            using var rsa=RSA.Create();
            rsa.ImportFromPem(File.ReadAllText(opts.PrivateKeyPath));
            var key=new RsaSecurityKey(rsa.ExportParameters(true));
            if(opts.EnableKeyRing)
            {
                _=ValidationParameters(opts);
                var expected=ReadPublic(opts.PublicKeyPath!,true);
                key.KeyId=Fingerprint(rsa);
                if(!StringComparer.Ordinal.Equals(key.KeyId,expected.KeyId))
                    throw new InvalidOperationException("Active RSA signing key does not match configured public key");
            }
            return new SigningCredentials(key,SecurityAlgorithms.RsaSha256);
        }
        if(!opts.EnableKeyRing&&opts.SecretKey.Length>=32)return new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(opts.SecretKey)),SecurityAlgorithms.HmacSha256);
        throw new InvalidOperationException("Для API авторизации требуется закрытый ключ подписи JWT");
    }
}
