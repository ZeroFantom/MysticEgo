using System.Globalization;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Configuration;
using Models.Autorization.Data;

namespace Models.Autorization.Security;

/// <summary>Explicit, locally provisioned grant. One public key and target audience per pilot identity.</summary>
public sealed class WorkloadGrant
{
    public Guid IdentityId {get;set;}
    public string PublicKeyPath {get;set;}="";
    public string Audience {get;set;}="";
    public string[] Scopes {get;set;}=[];
}

public sealed record WorkloadProof(Guid IdentityId,Guid Nonce,long IssuedUnix,string Audience,string Scope,string Signature);
public sealed record WorkloadAccess(string AccessToken,DateTime ExpiresAt);

/// <summary>Separate proof-of-key workload issuance; never creates account roles, refresh tokens or sessions.
/// Issued access tokens are short-lived bearers, not sender-constrained tokens.</summary>
public sealed class WorkloadTrust
{
    private sealed record Grant(RSAParameters Key,string Audience,HashSet<string> Scopes);
    private readonly Dictionary<Guid,Grant> grants=new();
    private readonly JwtOptions jwt;

    public WorkloadTrust(JwtOptions jwt,IEnumerable<WorkloadGrant> configured)
    {
        if(!jwt.EnableKeyRing||string.IsNullOrWhiteSpace(jwt.PrivateKeyPath)||!Label(jwt.Issuer,256)||
            string.IsNullOrWhiteSpace(jwt.Audience)||jwt.Audience.StartsWith("mysticego.service.",StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Workload proof requires RSA ring signing and an explicit issuer");
        _=JwtSigningKeys.SigningKey(jwt);
        this.jwt=jwt;
        var fingerprints=new HashSet<string>(StringComparer.Ordinal);
        var signingKeys=new[]{jwt.PublicKeyPath!}.Concat(jwt.AdditionalPublicKeyPaths)
            .Select(path=>JwtSigningKeys.ParsePublic(File.ReadAllText(path)).KeyId).ToHashSet(StringComparer.Ordinal);
        foreach(var item in configured)
        {
            if(grants.Count>=256||item.IdentityId==Guid.Empty||!AudienceValid(item.Audience)||
                string.Equals(item.Audience,jwt.Audience,StringComparison.Ordinal)||
                !Path.IsPathFullyQualified(item.PublicKeyPath)||item.Scopes is null||
                item.Scopes.Length is <1 or >16||item.Scopes.Any(x=>!Label(x,80)))
                throw new InvalidOperationException("Invalid workload grant");
            var key=JwtSigningKeys.ParsePublic(File.ReadAllText(item.PublicKeyPath));
            if(!fingerprints.Add(key.KeyId)||!grants.TryAdd(item.IdentityId,new(key.Parameters,item.Audience,
                new HashSet<string>(item.Scopes,StringComparer.Ordinal))))
                throw new InvalidOperationException("Duplicate workload identity or public key");
            if(signingKeys.Contains(key.KeyId))
                throw new InvalidOperationException("Workload and Auth signing keys must differ");
        }
        if(grants.Count==0)throw new InvalidOperationException("Workload grants are empty");
    }

    private static bool Label(string? s,int max)=>s is {Length:>0}&&s.Length<=max&&
        s.All(c=>char.IsAsciiLetterOrDigit(c)||c is '.' or '_' or '-' or ':');
    private static bool AudienceValid(string? s)=>Label(s,128)&&s!.StartsWith("mysticego.service.",StringComparison.Ordinal)
        &&s.Length>"mysticego.service.".Length;

    /// <summary>ASCII, newline-separated signed fields; all labels are restricted, UUIDs use lowercase D format.</summary>
    public static byte[] SigningInput(string issuer,WorkloadProof proof)
        =>Encoding.ASCII.GetBytes(string.Join("\n","mysticego.workload-proof.v1",issuer,
            proof.IdentityId.ToString("D"),proof.Nonce.ToString("D"),proof.IssuedUnix.ToString(CultureInfo.InvariantCulture),
            proof.Audience,proof.Scope));

    public async Task<WorkloadAccess?> ExchangeAsync(AuthDbContext db,WorkloadProof proof,DateTimeOffset now,CancellationToken ct)
    {
        if(proof.IdentityId==Guid.Empty||proof.Nonce==Guid.Empty||!grants.TryGetValue(proof.IdentityId,out var grant)||
            proof.Audience!=grant.Audience||proof.Scope is null||!grant.Scopes.Contains(proof.Scope)||
            proof.IssuedUnix<now.ToUnixTimeSeconds()-30||proof.IssuedUnix>now.ToUnixTimeSeconds()+30||
            proof.Signature is not {Length:>0 and <=4096})return null;
        try
        {
            var signature=Convert.FromBase64String(proof.Signature);
            using var rsa=RSA.Create();rsa.ImportParameters(grant.Key);
            if(signature.Length!=grant.Key.Modulus!.Length||
                !rsa.VerifyData(SigningInput(jwt.Issuer,proof),signature,HashAlgorithmName.SHA256,RSASignaturePadding.Pss))
                return null;
        }
        catch(Exception ex) when(ex is FormatException or CryptographicException or ArgumentException){return null;}

        // Shared DB uniqueness consumes one proof across replicas. The enabled identity predicate
        // prevents issuance from a previously revoked registration; in-flight revocation can race.
        var receiptExpiry=now.UtcDateTime.AddMinutes(2);
        var inserted=await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO workload_proof_receipts ("IdentityId","Nonce","ExpiresUtc")
            SELECT {proof.IdentityId},{proof.Nonce},{receiptExpiry}
            WHERE EXISTS (SELECT 1 FROM managed_identities WHERE "Id"={proof.IdentityId} AND "Enabled"={true})
            ON CONFLICT ("IdentityId","Nonce") DO NOTHING
            """,ct);
        if(inserted!=1)return null;
        var expired=await db.Set<Models.Autorization.Domain.Entities.WorkloadProofReceipt>().AsNoTracking()
            .Where(x=>x.ExpiresUtc<=now.UtcDateTime).OrderBy(x=>x.ExpiresUtc).Take(128).ToListAsync(ct);
        foreach(var row in expired)
            await db.Set<Models.Autorization.Domain.Entities.WorkloadProofReceipt>()
                .Where(x=>x.IdentityId==row.IdentityId&&x.Nonce==row.Nonce&&x.ExpiresUtc<=now.UtcDateTime).ExecuteDeleteAsync(ct);
        var expires=now.UtcDateTime.AddMinutes(2);
        var claims=new[]{new Claim(JwtRegisteredClaimNames.Sub,proof.IdentityId.ToString("D")),
            new Claim(JwtRegisteredClaimNames.Jti,Guid.NewGuid().ToString("D")),
            new Claim("token_use","service"),new Claim("scope",proof.Scope),
            new Claim("identity_id",proof.IdentityId.ToString("D"))};
        var token=new JwtSecurityToken(jwt.Issuer,grant.Audience,claims,now.UtcDateTime,expires,JwtSigningKeys.SigningKey(jwt));
        return new(new JwtSecurityTokenHandler().WriteToken(token),expires);
    }

    /// <summary>Dedicated consumer validation. Never use the ordinary account/device scheme for service tokens.</summary>
    public static Guid? Validate(string token,JwtOptions publicTrust,string audience,string scope)
    {
        if(!publicTrust.EnableKeyRing||!AudienceValid(audience)||!Label(scope,80)||
           !string.IsNullOrWhiteSpace(publicTrust.PrivateKeyPath)||string.IsNullOrWhiteSpace(publicTrust.Audience)||
           publicTrust.Audience.StartsWith("mysticego.service.",StringComparison.OrdinalIgnoreCase))return null;
        try
        {
            return ValidateWithResolver(token,publicTrust.Issuer,audience,scope,
                JwtSigningKeys.ValidationParameters(publicTrust).IssuerSigningKeyResolver!);
        }
        catch(Exception ex) when(ex is SecurityTokenException or ArgumentException or InvalidOperationException or IOException or CryptographicException){return null;}
    }

    /// <summary>Reuse the node's active public ring resolver, but never its account authorization policy.</summary>
    public static Guid? ValidateWithResolver(string token,string issuer,string audience,string scope,IssuerSigningKeyResolver resolver)
    {
        if(!Label(issuer,256)||!AudienceValid(audience)||!Label(scope,80)||
           string.IsNullOrEmpty(token)||token.Length>16384||resolver is null)return null;
        try
        {
            var parameters=new TokenValidationParameters
            {
                ValidateIssuer=true,ValidIssuer=issuer,ValidateAudience=true,ValidAudience=audience,
                ValidateLifetime=true,RequireExpirationTime=true,RequireSignedTokens=true,
                ValidateIssuerSigningKey=true,ValidAlgorithms=[SecurityAlgorithms.RsaSha256],
                TryAllIssuerSigningKeys=false,ClockSkew=TimeSpan.FromSeconds(5),
                IgnoreTrailingSlashWhenValidatingAudience=false,
                IssuerSigningKeyResolver=(raw,securityToken,kid,p)=>string.IsNullOrEmpty(kid)
                    ?Array.Empty<SecurityKey>():resolver(raw,securityToken,kid,p)
            };
            var principal=new JwtSecurityTokenHandler{MapInboundClaims=false}.ValidateToken(token,parameters,out var validated);
            if(validated is not JwtSecurityToken jwtToken||jwtToken.Audiences.Count()!=1||jwtToken.Audiences.Single()!=audience)return null;
            string? One(string name)
            {
                var values=principal.FindAll(name).ToArray();
                return values.Length==1?values[0].Value:null;
            }
            if(One("token_use")!="service"||One("scope")!=scope||
                principal.HasClaim(x=>x.Type is "role" or "role_code" or "permission" or "mystic_session" or ClaimTypes.Role or ClaimTypes.NameIdentifier)||
                !Guid.TryParse(One("identity_id"),out var id)||id==Guid.Empty||One("sub")!=id.ToString("D"))return null;
            return id;
        }
        catch(Exception ex) when(ex is SecurityTokenException or ArgumentException or InvalidOperationException or IOException or CryptographicException){return null;}
    }
}
