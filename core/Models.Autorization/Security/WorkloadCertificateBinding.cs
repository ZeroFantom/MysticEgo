using System.IdentityModel.Tokens.Jwt;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Microsoft.IdentityModel.Tokens;

namespace Models.Autorization.Security;

/// <summary>RFC 8705 certificate confirmation claim. This helper does not validate
/// signatures or TLS chains. Resource callers must independently validate both.</summary>
public static class WorkloadCertificateBinding
{
    public static string Thumbprint(X509Certificate2 certificate)
        =>Base64UrlEncoder.Encode(SHA256.HashData(certificate.RawData));

    public static bool IsCanonical(string value)
    {
        if(value.Length!=43||value.Any(c=>!(char.IsAsciiLetterOrDigit(c)||c is '-' or '_')))return false;
        try
        {
            var bytes=Base64UrlEncoder.DecodeBytes(value);
            return bytes.Length==32&&Base64UrlEncoder.Encode(bytes)==value;
        }
        catch(FormatException){return false;}
    }

    /// <summary>Call only with a signature-validated token for authorization.
    /// No cnf means a legacy bearer; malformed or duplicate cnf is never legacy.</summary>
    public static bool TryRead(string token,out string? thumbprint)
    {
        thumbprint=null;
        if(string.IsNullOrEmpty(token)||token.Length>16384)return false;
        try
        {
            var jwt=new JwtSecurityTokenHandler().ReadJwtToken(token);
            using var json=JsonDocument.Parse(Base64UrlEncoder.DecodeBytes(jwt.RawPayload));
            var values=json.RootElement.EnumerateObject().Where(p=>p.NameEquals("cnf")).ToArray();
            if(values.Length==0)return true;
            if(values.Length!=1||values[0].Value.ValueKind!=JsonValueKind.Object)return false;
            var members=values[0].Value.EnumerateObject().ToArray();
            if(members.Length!=1||!members[0].NameEquals("x5t#S256")||members[0].Value.ValueKind!=JsonValueKind.String)return false;
            var value=members[0].Value.GetString();
            if(value is null||!IsCanonical(value))return false;
            thumbprint=value;
            return true;
        }
        catch(Exception ex) when(ex is ArgumentException or FormatException or JsonException or InvalidOperationException or SecurityTokenException)
        {return false;}
    }

    public static bool Matches(string token,X509Certificate2? presented,bool required)
    {
        if(!TryRead(token,out var expected))return false;
        if(expected is null)return !required;
        return presented is not null&&Thumbprint(presented)==expected;
    }
}
