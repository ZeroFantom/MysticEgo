using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.IdentityModel.Tokens;

namespace Models.Autorization.Security;

/// <summary>Reloads a locally provisioned, public-only trust manifest on demand.
/// The deployment controller must protect the path and replace the entire file atomically.
/// Invalid or rolled-back snapshots fail closed, with no fallback to obsolete keys.
/// Monotonic generation protection is process-local, not a durable anti-rollback store.
/// </summary>
public sealed class RsaPublicTrustManifest
{
    private const int MaxBytes=32768;
    private static readonly TimeSpan Interval=TimeSpan.FromSeconds(5);
    private readonly string path;
    private readonly TimeProvider clock;
    private readonly object gate=new();
    private long checkedAt;
    private long generation;
    private byte[]? digest;
    private Snapshot? current;
    internal sealed record Snapshot(long Generation,byte[] Digest,Dictionary<string,SecurityKey> Keys,SecurityKey? Legacy);

    public RsaPublicTrustManifest(string path,TimeProvider? clock=null)
    {
        if(string.IsNullOrWhiteSpace(path)||!Path.IsPathFullyQualified(path))
            throw new InvalidOperationException("Public trust manifest requires an absolute provisioned path");
        this.path=path;
        this.clock=clock??TimeProvider.System;
        Publish(Read());
        checkedAt=this.clock.GetTimestamp();
    }

    private Snapshot Read()
    {
        using var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete);
        if(file.Length is <=0 or >MaxBytes)throw new InvalidOperationException("Invalid trust manifest size");
        var data=new byte[(int)file.Length];
        file.ReadExactly(data);
        if(file.ReadByte()!=-1)throw new InvalidOperationException("Trust manifest changed while reading");
        return Parse(data);
    }

    internal static Snapshot Parse(byte[] data)
    {
        if(data.Length is <=0 or >MaxBytes)throw new InvalidOperationException("Invalid trust manifest size");
        using var json=JsonDocument.Parse(data,new JsonDocumentOptions{MaxDepth=4});
        var root=json.RootElement;
        if(root.ValueKind!=JsonValueKind.Object)throw new InvalidOperationException("Invalid trust manifest");
        var fields=new HashSet<string>(StringComparer.Ordinal);
        foreach(var p in root.EnumerateObject())
            if(!fields.Add(p.Name)||p.Name is not ("generation" or "publicKeys" or "legacyKid"))
                throw new InvalidOperationException("Invalid trust manifest field");
        if(!root.TryGetProperty("generation",out var version)||!version.TryGetInt64(out var number)||number<=0||
           !root.TryGetProperty("publicKeys",out var entries)||entries.ValueKind!=JsonValueKind.Array||
           entries.GetArrayLength() is <1 or >8)
            throw new InvalidOperationException("Invalid trust manifest generation or key count");
        var keys=new Dictionary<string,SecurityKey>(StringComparer.Ordinal);
        foreach(var item in entries.EnumerateArray())
        {
            if(item.ValueKind!=JsonValueKind.String||item.GetString() is not {Length:>0 and <=8192} pem)
                throw new InvalidOperationException("Invalid public trust key");
            var key=JwtSigningKeys.ParsePublic(pem);
            if(!keys.TryAdd(key.KeyId,key))throw new InvalidOperationException("Duplicate public trust key");
        }
        SecurityKey? legacy=null;
        if(root.TryGetProperty("legacyKid",out var legacyValue)&&legacyValue.ValueKind!=JsonValueKind.Null)
        {
            if(legacyValue.ValueKind!=JsonValueKind.String||legacyValue.GetString() is not {Length:43} kid||
               !keys.TryGetValue(kid,out legacy))throw new InvalidOperationException("Legacy trust key is not registered");
        }
        return new(number,SHA256.HashData(data),keys,legacy);
    }

    private void Publish(Snapshot next)
    {
        if(next.Generation<generation||(next.Generation==generation&&
           (digest is null||!CryptographicOperations.FixedTimeEquals(digest,next.Digest))))
            throw new InvalidOperationException("Trust manifest rollback or generation reuse");
        generation=next.Generation;
        digest=next.Digest;
        current=next;
    }

    public IEnumerable<SecurityKey> Resolve(string? kid)
    {
        lock(gate)
        {
            var now=clock.GetTimestamp();
            if(clock.GetElapsedTime(checkedAt,now)>=Interval)
            {
                checkedAt=now;
                try{Publish(Read());}
                catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or JsonException or
                      InvalidOperationException or ArgumentException or CryptographicException)
                {current=null;}
            }
            if(current is not { } snapshot)return Array.Empty<SecurityKey>();
            if(string.IsNullOrEmpty(kid))
                return snapshot.Legacy is { } legacy?new[]{legacy}:Array.Empty<SecurityKey>();
            return snapshot.Keys.TryGetValue(kid,out var key)?new[]{key}:Array.Empty<SecurityKey>();
        }
    }
}
