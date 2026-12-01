using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Models.Autorization.Data;

/// <summary>Independent recovery authority evidence, never a restore activation grant.
/// Current generation and verifier must be provided by a trusted external authority, not the backup.</summary>
public static class AuthRecoveryCheckpoint
{
    public sealed record Evidence(string Realm,long Generation,string EnvelopeSha256,string Signature);
    public static byte[] SigningPayload(string realm,long generation,string envelopeSha256)
    {
        if(string.IsNullOrEmpty(realm)||realm.Length>128||!Regex.IsMatch(realm,@"\A[A-Za-z0-9_.-]+\z")||
            generation<=0||string.IsNullOrEmpty(envelopeSha256)||!Regex.IsMatch(envelopeSha256,@"\A[0-9A-F]{64}\z"))
            throw new InvalidOperationException("Invalid checkpoint contract.");
        return Encoding.ASCII.GetBytes("mysticego.auth.recovery-checkpoint.v1\n"+realm+"\n"+
            generation.ToString(CultureInfo.InvariantCulture)+"\n"+envelopeSha256);
    }
    public static bool Matches(Evidence evidence,string realm,long currentGeneration,RSA trustedVerifier,byte[] envelope)
    {
        if(evidence is null||trustedVerifier is null||trustedVerifier.KeySize<2048||
            currentGeneration<=0||evidence.Generation!=currentGeneration||evidence.Realm!=realm||
            string.IsNullOrEmpty(evidence.Signature)||evidence.Signature.Length>2048)return false;
        try
        {
            var payload=SigningPayload(evidence.Realm,evidence.Generation,evidence.EnvelopeSha256);
            var signature=Convert.FromBase64String(evidence.Signature);
            if(!trustedVerifier.VerifyData(payload,signature,HashAlgorithmName.SHA256,RSASignaturePadding.Pss))return false;
            return CryptographicOperations.FixedTimeEquals(Convert.FromHexString(evidence.EnvelopeSha256),SHA256.HashData(envelope));
        }
        catch(FormatException){return false;}
        catch(InvalidOperationException){return false;}
        catch(CryptographicException){return false;}
    }
}
