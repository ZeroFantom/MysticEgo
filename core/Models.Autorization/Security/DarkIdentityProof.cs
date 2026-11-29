using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Models.Autorization.Security;

// Versioned, domain-separated P-256 proof of possession. No token issuance.
public static class DarkIdentityProof
{
    public const string Protocol="mysticego.darkidentity.candidate.v1";
    public const string PresenceProtocol="mysticego.darkidentity.presence.v1";
    public const string PresenceKind="mobile-presence";
    public const string DeliveryKind="mobile-delivery";
    public const string DeliveryProtocol="mysticego.darkidentity.delivery.v1";
    public static bool ValidKind(string? kind)=>kind is "mobile" or "darkcard" or "darkring";
    public static bool ValidRealm(string? realm)=>realm is not null&&Regex.IsMatch(realm,@"\A[A-Za-z0-9._:-]{1,128}\z");
    public static bool CanonicalKey(string? encoded,out string fingerprint)
    {
        fingerprint="";
        if(string.IsNullOrEmpty(encoded)||encoded.Length>256)return false;
        try
        {
            var bytes=Convert.FromBase64String(encoded);
            if(Convert.ToBase64String(bytes)!=encoded)return false;
            using var key=ECDsa.Create();
            key.ImportSubjectPublicKeyInfo(bytes,out var read);
            if(read!=bytes.Length||key.ExportParameters(false).Curve.Oid.Value!="1.2.840.10045.3.1.7"||!key.ExportSubjectPublicKeyInfo().AsSpan().SequenceEqual(bytes))return false;
            fingerprint=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            return true;
        }
        catch(Exception e) when(e is CryptographicException or FormatException or ArgumentException){return false;}
    }
    public static byte[] Payload(string realm,Guid owner,Guid session,Guid id,string kind,string fingerprint,string nonce,DateTime expires,Guid? target=null)
    {
        var fields=string.Join("\n",kind==DeliveryKind?DeliveryProtocol:kind==PresenceKind?PresenceProtocol:Protocol,realm,owner.ToString("D"),session.ToString("D"),id.ToString("D"),kind,fingerprint,nonce,new DateTimeOffset(expires,TimeSpan.Zero).ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture));
        if(kind==DeliveryKind)fields+="\n"+(target??throw new ArgumentException("Delivery target required")).ToString("D");
        return Encoding.UTF8.GetBytes(fields);
    }
    public static bool Verify(string publicKey,byte[] payload,string? signature)
    {
        if(!CanonicalKey(publicKey,out _)||string.IsNullOrEmpty(signature)||signature.Length>128)return false;
        try
        {
            var bytes=Convert.FromBase64String(signature);
            if(bytes.Length is <8 or >72||Convert.ToBase64String(bytes)!=signature)return false;
            using var key=ECDsa.Create();key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(publicKey),out _);
            return key.VerifyData(payload,bytes,HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence);
        }
        catch(Exception e) when(e is CryptographicException or FormatException or ArgumentException){return false;}
    }
}
