using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Configuration;
using Models.Autorization.Data;

namespace Models.Autorization.Security;

/// <summary>Auth-only live validation pilot for legacy managed device JWTs.
/// No network endpoint or permission grant. Consumers must separately authorize
/// the exact resource and must not cache a positive result across operations.</summary>
public static class DeviceTokenState
{
    public static async Task<bool> IsActiveAsync(AuthDbContext db,JwtOptions trust,string token,
        Guid expectedIdentity,string expectedKind,CancellationToken ct=default)
    {
        if(expectedIdentity==Guid.Empty||expectedKind is not ("agent" or "local" or "global" or "audit" or "orchestra")||
            string.IsNullOrEmpty(token)||token.Length>16384||!trust.EnableKeyRing||
            string.IsNullOrWhiteSpace(trust.PublicKeyPath)||!string.IsNullOrEmpty(trust.PrivateKeyPath)||
            string.IsNullOrWhiteSpace(trust.Issuer)||string.IsNullOrWhiteSpace(trust.Audience)||
            trust.Audience.StartsWith("mysticego.service.",StringComparison.OrdinalIgnoreCase))
            return false;
        try
        {
            var parameters=JwtSigningKeys.ValidationParameters(trust);
            parameters.ValidAlgorithms=[SecurityAlgorithms.RsaSha256];
            parameters.IgnoreTrailingSlashWhenValidatingAudience=false;
            var resolver=parameters.IssuerSigningKeyResolver;
            if(resolver is null)return false;
            parameters.IssuerSigningKeyResolver=(raw,securityToken,kid,p)=>string.IsNullOrEmpty(kid)
                ?Array.Empty<SecurityKey>():resolver(raw,securityToken,kid,p);
            var principal=new JwtSecurityTokenHandler{MapInboundClaims=false}.ValidateToken(token,parameters,out var validated);
            if(validated is not JwtSecurityToken jwt||jwt.Audiences.Count()!=1||
                jwt.Audiences.Single()!=trust.Audience||jwt.ValidTo<=DateTime.UtcNow)return false;
            string? One(string type)
            {
                var values=principal.FindAll(type).ToArray();
                return values.Length==1?values[0].Value:null;
            }
            if(One("token_use")!="device"||One("identity_kind")!=expectedKind||
                One("identity_id")!=expectedIdentity.ToString("D")||
                One("sub")!=expectedIdentity.ToString("D")||
                One(ClaimTypes.NameIdentifier)!=expectedIdentity.ToString("D")||
                One(ClaimTypes.Role)!=expectedKind||
                principal.HasClaim(x=>x.Type is "role" or "roles" or "role_code" or "permission" or "scope" or
                    "mystic_session" or "workload_key_id" or "workload_key_revision"))
                return false;
        }
        catch(Exception ex) when(ex is SecurityTokenException or ArgumentException or InvalidOperationException or
            IOException or CryptographicException or UnauthorizedAccessException)
        {return false;}
        // Database errors propagate; the caller must treat them as unavailable, never as authorization.
        return await db.ManagedIdentities.AsNoTracking().AnyAsync(x=>x.Id==expectedIdentity&&
            x.Kind==expectedKind&&x.Enabled,ct);
    }
}
