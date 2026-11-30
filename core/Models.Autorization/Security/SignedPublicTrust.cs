using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.IdentityModel.Tokens;

namespace Models.Autorization.Security;

/// <summary>Signed, realm-bound public trust publication. The independent provisioner signing key
/// must never be shared with the JWT issuer or resource nodes. The cache is protected by OS ACLs.</summary>
public sealed class SignedPublicTrust
{
    public const int MaxPackageBytes=65536;
    private readonly object gate=new();
    private readonly RSAParameters root;
    private readonly string issuer,audience,cachePath;
    private readonly TimeProvider clock;
    private long lastSuccess;
    private bool confirmed;
    private Publication? current;
    private sealed record Publication(RsaPublicTrustManifest.Snapshot Manifest,long ExpiresUnix);

    public SignedPublicTrust(string publicRootPem,string issuer,string audience,string cachePath,TimeProvider? clock=null)
    {
        if(!Path.IsPathFullyQualified(cachePath)||!ValidRealm(issuer)||!ValidRealm(audience))
            throw new InvalidOperationException("Invalid signed trust configuration");
        this.root=JwtSigningKeys.ParsePublic(publicRootPem).Parameters;
        this.issuer=issuer;this.audience=audience;this.cachePath=cachePath;
        this.clock=clock??TimeProvider.System;
        // An expired but authentically signed cache still establishes the generation floor.
        if(File.Exists(cachePath))current=Parse(ReadBounded(cachePath));
    }

    private static bool ValidRealm(string value)=>!string.IsNullOrWhiteSpace(value)&&value.Length<=256&&
        !value.Any(char.IsControl);

    public static byte[] ReadBounded(string path)
    {
        using var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete);
        if(file.Length is <=0 or >MaxPackageBytes)throw new InvalidOperationException("Invalid trust package size");
        var bytes=new byte[(int)file.Length];
        file.ReadExactly(bytes);
        if(file.ReadByte()!=-1)throw new InvalidOperationException("Trust package changed during read");
        return bytes;
    }

    // Signature covers exact payload bytes, with domain separation. Payload contains issuer,
    // audience, expiration and base64-encoded manifest. No JSON canonicalization is necessary.
    public static byte[] SigningInput(byte[] payload)
    {
        var prefix=Encoding.ASCII.GetBytes("mysticego.public-trust.v1\n");
        return [..prefix,..payload];
    }

    private Publication Parse(byte[] package)
    {
        if(package.Length is <=0 or >MaxPackageBytes)throw new InvalidOperationException("Invalid trust package size");
        using var envelope=JsonDocument.Parse(package,new JsonDocumentOptions{MaxDepth=4});
        var e=envelope.RootElement;
        StrictFields(e,"payload","signature");
        var payload=e.GetProperty("payload").GetBytesFromBase64();
        var signature=e.GetProperty("signature").GetBytesFromBase64();
        if(payload.Length>49152||signature.Length!=root.Modulus!.Length)
            throw new InvalidOperationException("Invalid trust signature size");
        using var rsa=RSA.Create();rsa.ImportParameters(root);
        if(!rsa.VerifyData(SigningInput(payload),signature,HashAlgorithmName.SHA256,RSASignaturePadding.Pss))
            throw new CryptographicException("Invalid trust publication signature");
        using var document=JsonDocument.Parse(payload,new JsonDocumentOptions{MaxDepth=4});
        var p=document.RootElement;
        StrictFields(p,"issuer","audience","expiresUnix","manifest");
        if(p.GetProperty("issuer").GetString()!=issuer||p.GetProperty("audience").GetString()!=audience)
            throw new InvalidOperationException("Trust publication realm mismatch");
        var expires=p.GetProperty("expiresUnix").GetInt64();
        if(expires<=0)throw new InvalidOperationException("Invalid trust expiry");
        var manifest=RsaPublicTrustManifest.Parse(p.GetProperty("manifest").GetBytesFromBase64());
        var rootKid=JwtSigningKeys.ParsePublic(rsa.ExportSubjectPublicKeyInfoPem()).KeyId;
        if(manifest.Keys.ContainsKey(rootKid))throw new InvalidOperationException("Provisioning root cannot be a JWT key");
        return new(manifest,expires);
    }

    private static void StrictFields(JsonElement element,params string[] names)
    {
        if(element.ValueKind!=JsonValueKind.Object)throw new InvalidOperationException("Invalid trust package object");
        var expected=new HashSet<string>(names,StringComparer.Ordinal);
        foreach(var p in element.EnumerateObject())
            if(!expected.Remove(p.Name))throw new InvalidOperationException("Unexpected or duplicate trust package field");
        if(expected.Count!=0)throw new InvalidOperationException("Missing trust package field");
    }

    // Read-only validation before serving the package; never serve arbitrary file contents.
    public void VerifyForServing(byte[] package)
    {
        var publication=Parse(package);
        ValidateExpiry(publication);
    }

    private void ValidateExpiry(Publication publication)
    {
        var now=clock.GetUtcNow().ToUnixTimeSeconds();
        if(publication.ExpiresUnix<=now||publication.ExpiresUnix>now+86400)
            throw new InvalidOperationException("Trust publication expired or exceeds validity window");
    }

    public void Accept(byte[] package)
    {
        lock(gate)
        {
            try
            {
                var next=Parse(package);
                ValidateExpiry(next);
                if(current is { } prior&&(next.Manifest.Generation<prior.Manifest.Generation||
                    (next.Manifest.Generation==prior.Manifest.Generation&&
                    (!CryptographicOperations.FixedTimeEquals(next.Manifest.Digest,prior.Manifest.Digest)||
                    next.ExpiresUnix<prior.ExpiresUnix))))
                    throw new InvalidOperationException("Trust publication rollback or generation reuse");
                if(current is null||next.Manifest.Generation!=current.Manifest.Generation||next.ExpiresUnix!=current.ExpiresUnix)
                {
                    var temporary=cachePath+"."+Guid.NewGuid().ToString("N")+".tmp";
                    try
                    {
                        using(var stream=new FileStream(temporary,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                        {stream.Write(package);stream.Flush(true);}
                        File.Move(temporary,cachePath,true);
                    }
                    finally{if(File.Exists(temporary))File.Delete(temporary);}
                }
                current=next;lastSuccess=clock.GetTimestamp();confirmed=true;
            }
            catch {confirmed=false;throw;}
        }
    }

    public IEnumerable<SecurityKey> Resolve(string? kid)
    {
        lock(gate)
        {
            if(!confirmed||current is not { } active||
               clock.GetElapsedTime(lastSuccess)>=TimeSpan.FromSeconds(60)||
               active.ExpiresUnix<=clock.GetUtcNow().ToUnixTimeSeconds())return Array.Empty<SecurityKey>();
            var snapshot=active.Manifest;
            return string.IsNullOrEmpty(kid)
                ? (snapshot.Legacy is { } legacy?new[]{legacy}:Array.Empty<SecurityKey>())
                : (snapshot.Keys.TryGetValue(kid,out var key)?new[]{key}:Array.Empty<SecurityKey>());
        }
    }
}
