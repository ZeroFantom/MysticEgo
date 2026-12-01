using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Npgsql;
using NpgsqlTypes;

namespace Models.Autorization.Data;

/// <summary>Independent recovery authority storage/verification pilot. Provision its database
/// separately from Auth and never restore its state from an Auth backup. Trusted callers only.
/// No web endpoint, production registration, automatic signing or activation authority.</summary>
public sealed class AuthRecoveryAuthority(NpgsqlDataSource independentStore)
{
    public sealed record State(string Realm,long Generation,string? EnvelopeSha256);
    public sealed record FreshEvidence(string Realm,long Generation,string EnvelopeSha256,string Challenge,
        long IssuedUnix,string Signature);
    public static string NewChallenge()=>Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    private static bool RealmValid(string realm)=>!string.IsNullOrEmpty(realm)&&realm.Length<=128&&
        Regex.IsMatch(realm,@"\A[A-Za-z0-9_.-]+\z");
    private static bool HexValid(string? value)=>value is not null&&Regex.IsMatch(value,@"\A[0-9A-F]{64}\z");
    private static void ValidateRealm(string realm)
    {if(!RealmValid(realm))throw new InvalidOperationException("Invalid authority realm.");}

    // Explicit setup belongs to an independent administrator. There is deliberately no runtime
    // CREATE, upsert, generation reset or fallback-to-backup operation in this class.
    public async Task<State?> ReadAsync(string realm,CancellationToken ct=default)
    {
        ValidateRealm(realm);
        await using var cmd=independentStore.CreateCommand(
            "SELECT generation,envelope_sha256 FROM recovery_authority.realm_state WHERE realm=@realm");
        cmd.Parameters.AddWithValue("realm",realm);
        await using var reader=await cmd.ExecuteReaderAsync(ct);
        if(!await reader.ReadAsync(ct))return null;
        var generation=reader.GetInt64(0);var digest=reader.IsDBNull(1)?null:reader.GetString(1);
        if(generation<0||(digest!=null&&(!HexValid(digest)||generation==0))||await reader.ReadAsync(ct))
            throw new InvalidOperationException("Authority state invalid.");
        return new(realm,generation,digest);
    }

    /// <summary>CAS advance; null digest invalidates previous recovery evidence.
    /// A separately authorized publication may bind a newly verified snapshot at the next generation.
    /// Caller must fence writers and coordinate security changes; not yet wired to Auth mutation paths.</summary>
    public async Task<bool> AdvanceAsync(string realm,long expectedGeneration,string? digest,CancellationToken ct=default)
    {
        ValidateRealm(realm);
        if(expectedGeneration<0||expectedGeneration==long.MaxValue||(digest!=null&&!HexValid(digest)))
            throw new InvalidOperationException("Invalid authority transition.");
        await using var cmd=independentStore.CreateCommand(
            "SELECT recovery_authority.advance_generation(@realm,@expected,@digest)");
        cmd.Parameters.AddWithValue("realm",realm);
        cmd.Parameters.AddWithValue("expected",expectedGeneration);
        cmd.Parameters.Add("digest",NpgsqlDbType.Text).Value=(object?)digest??DBNull.Value;
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    /// <summary>Trusted recovery coordinator only. Signature/realm/nonce validation
    /// precedes the independently durable single-use check. No activation grant.</summary>
    public async Task<bool> VerifyAndConsumeAsync(FreshEvidence proof,string realm,string challenge,
        long minimumGeneration,RSA trustedVerifier,byte[] encryptedEnvelope,CancellationToken ct=default)
    {
        if(!Verify(proof,realm,challenge,minimumGeneration,DateTimeOffset.UtcNow,trustedVerifier,encryptedEnvelope))
            return false;
        await using var cmd=independentStore.CreateCommand(
            "SELECT recovery_authority.consume_challenge(@realm,@generation,@digest,@challenge)");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",realm);
        cmd.Parameters.AddWithValue("generation",proof.Generation);
        cmd.Parameters.AddWithValue("digest",proof.EnvelopeSha256);
        cmd.Parameters.AddWithValue("challenge",challenge);
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    private static byte[] Payload(string realm,long generation,string digest,string challenge,long issuedUnix)
    {
        ValidateRealm(realm);
        if(generation<=0||!HexValid(digest)||!HexValid(challenge)||issuedUnix<=0)
            throw new InvalidOperationException("Invalid fresh evidence.");
        return Encoding.ASCII.GetBytes("mysticego.auth.recovery-freshness.v1\n"+realm+"\n"+
            generation.ToString(CultureInfo.InvariantCulture)+"\n"+digest+"\n"+challenge+"\n"+
            issuedUnix.ToString(CultureInfo.InvariantCulture));
    }

    // Only the stored current digest is signed; no generic message/signing endpoint.
    public async Task<FreshEvidence?> AttestAsync(string realm,string challenge,RSA authorityKey,CancellationToken ct=default)
    {
        if(!HexValid(challenge)||authorityKey.KeySize<2048)throw new InvalidOperationException("Invalid attestation request.");
        var state=await ReadAsync(realm,ct);
        if(state?.EnvelopeSha256 is not { } digest||state.Generation<=0)return null;
        var issued=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var sig=authorityKey.SignData(Payload(realm,state.Generation,digest,challenge,issued),
            HashAlgorithmName.SHA256,RSASignaturePadding.Pss);
        return new(realm,state.Generation,digest,challenge,issued,Convert.ToBase64String(sig));
    }

    // Proof is valid only for a caller-generated unique outstanding challenge and a short time window.
    // A generation may advance just after attestation; this is not a continuous lease or activation gate.
    public static bool Verify(FreshEvidence proof,string realm,string challenge,long minimumGeneration,
        DateTimeOffset now,RSA trustedVerifier,byte[] encryptedEnvelope)
    {
        if(proof is null||trustedVerifier is null||trustedVerifier.KeySize<2048||!RealmValid(realm)||
            !HexValid(challenge)||proof.Realm!=realm||proof.Challenge!=challenge||minimumGeneration<=0||
            proof.Generation<minimumGeneration||string.IsNullOrEmpty(proof.Signature)||proof.Signature.Length>2048)
            return false;
        var unix=now.ToUnixTimeSeconds();
        if(proof.IssuedUnix<unix-30||proof.IssuedUnix>unix+2)return false;
        try
        {
            if(!trustedVerifier.VerifyData(Payload(proof.Realm,proof.Generation,proof.EnvelopeSha256,proof.Challenge,proof.IssuedUnix),
                Convert.FromBase64String(proof.Signature),HashAlgorithmName.SHA256,RSASignaturePadding.Pss))return false;
            return CryptographicOperations.FixedTimeEquals(Convert.FromHexString(proof.EnvelopeSha256),
                SHA256.HashData(encryptedEnvelope));
        }
        catch(FormatException){return false;}
        catch(InvalidOperationException){return false;}
        catch(CryptographicException){return false;}
    }
}
