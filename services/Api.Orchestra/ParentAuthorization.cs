using System.Security.Claims;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using System.IdentityModel.Tokens.Jwt;
using Microsoft.IdentityModel.Tokens;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra;

public sealed class ParentAuthorization(IOptionsMonitor<JwtBearerOptions> options)
{
    public const string Header = "X-Mystic-Parent";
    public sealed record Decision(LiveSessionResult Status,Guid? Identity,string? Kind);
    public ClaimsPrincipal? Validate(string? token)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length > 8192) return null;
        try
        {
            var parsed = new JwtSecurityTokenHandler().ValidateToken(token,
                options.Get(JwtBearerDefaults.AuthenticationScheme).TokenValidationParameters, out _);
            return parsed.HasClaim("token_use", "device") &&
                (parsed.IsInRole("global") || parsed.IsInRole("local")) ? parsed : null;
        }
        catch (Exception error) when (error is SecurityTokenException or ArgumentException) { return null; }
    }

    /// <summary>Strict secondary credential boundary. Validate the parent token itself,
    /// not the user's Authorization header. An absent header is distinct from a denied
    /// credential; callers must never interpret rejection as an operator without a parent.</summary>
    public async Task<Decision> CheckRequiredAsync(IHeaderDictionary headers,HttpClient http,string authUrl,CancellationToken ct)
    {
        if(!headers.ContainsKey(Header))return new(LiveSessionResult.Active,null,null);
        var supplied=headers[Header];
        if(supplied.Count!=1||supplied[0] is not {Length:>0 and <=8192} token||
            token.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '-' or '_' or '.')))
            return new(LiveSessionResult.Rejected,null,null);
        Guid identity;string kind;DateTime expiresAt;
        try
        {
            var trust=options.Get(JwtBearerDefaults.AuthenticationScheme).TokenValidationParameters.Clone();
            var resolver=trust.IssuerSigningKeyResolver;
            if(resolver is null||string.IsNullOrWhiteSpace(trust.ValidIssuer)||
                trust.SignatureValidator is not null||trust.SignatureValidatorUsingConfiguration is not null||
                trust.IssuerSigningKeyResolverUsingConfiguration is not null)
                return new(LiveSessionResult.Unavailable,null,null);
            trust.ValidateIssuer=true;trust.ValidateAudience=true;trust.ValidateLifetime=true;trust.ValidateIssuerSigningKey=true;
            trust.RequireSignedTokens=true;trust.RequireExpirationTime=true;trust.TryAllIssuerSigningKeys=false;
            trust.ValidAlgorithms=[SecurityAlgorithms.RsaSha256];trust.IgnoreTrailingSlashWhenValidatingAudience=false;
            trust.IssuerSigningKey=null;trust.IssuerSigningKeys=null;
            trust.IssuerSigningKeyResolver=(raw,jwt,kid,parameters)=>string.IsNullOrEmpty(kid)
                ?Array.Empty<SecurityKey>():resolver(raw,jwt,kid,parameters);
            var parsed=new JwtSecurityTokenHandler{MapInboundClaims=false}.ValidateToken(token,trust,out var validated);
            string? One(string type)
            {
                var values=parsed.FindAll(type).ToArray();
                return values.Length==1?values[0].Value:null;
            }
            var id=One("identity_id");var role=One("identity_kind");
            if(validated is not JwtSecurityToken jwt||jwt.Audiences.Count()!=1||jwt.ValidTo<=DateTime.UtcNow||
                One("token_use")!="device"||role is not ("local" or "global")||
                !Guid.TryParseExact(id,"D",out identity)||identity==Guid.Empty||id!=identity.ToString("D")||
                One("sub")!=id||One(ClaimTypes.NameIdentifier)!=id||One(ClaimTypes.Role)!=role||
                parsed.HasClaim(x=>x.Type is "role" or "roles" or "role_code" or "permission" or "scope" or
                    "mystic_session" or "workload_key_id" or "workload_key_revision"))
                return new(LiveSessionResult.Rejected,null,null);
            kind=role;expiresAt=jwt.ValidTo;
        }
        catch(Exception ex) when(ex is SecurityTokenException or ArgumentException)
        {return new(LiveSessionResult.Rejected,null,null);}
        catch(Exception ex) when(ex is InvalidOperationException or IOException or System.Security.Cryptography.CryptographicException or UnauthorizedAccessException)
        {return new(LiveSessionResult.Unavailable,null,null);}
        try
        {
            var result=await new LiveDeviceValidation(http,authUrl).CheckAsync(identity,kind,"Bearer "+token,ct);
            if(result==LiveSessionResult.Active&&expiresAt<=DateTime.UtcNow)
                return new(LiveSessionResult.Rejected,null,null);
            return result==LiveSessionResult.Active?new(result,identity,kind):new(result,null,null);
        }
        catch(InvalidOperationException){return new(LiveSessionResult.Unavailable,null,null);}
    }
}
