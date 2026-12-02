using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Models.Autorization.Data;

/// <summary>Bounded local encrypted Auth snapshot and encrypted Data Protection ring bundle.
/// Restore only to a new quarantine directory. Wrapping certificate, JWT keys and backup key
/// are deliberately not included. No authority to activate a restored deployment.</summary>
public static class AuthBackupEnvelope
{
    private static readonly byte[] Magic=Encoding.ASCII.GetBytes("MYSTICEGO-AUTH-BACKUP-1");
    private const int DbLimit=32*1024*1024,XmlLimit=256*1024,EnvelopeLimit=64*1024*1024;
    private const UnixFileMode DirMode=UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute;
    private const UnixFileMode PrivateMode=UnixFileMode.UserRead|UnixFileMode.UserWrite;
    private static readonly JsonSerializerOptions Json=new(){UnmappedMemberHandling=JsonUnmappedMemberHandling.Disallow,MaxDepth=8};
    public sealed record Restored(string Directory,string DatabasePath,string KeyRingPath,bool ActivationAllowed)
    {
        public string? CandidateSha256 {get;internal init;}
        // Only the successful single-use restore path attaches this provenance.
        // Trusted in-process receipt, not a signed or portable attestation.
        public AuthRecoveryAuthority.FreshEvidence? SingleUseEvidence {get;internal init;}
    }
    private sealed record Entry(string Name,string Sha256,byte[] Bytes);
    private sealed record Manifest(int Version,string Realm,Guid BackupId,DateTime CreatedUtc,Entry[] Entries);
    private static void Private(string path,bool directory)
    {
        if(OperatingSystem.IsWindows())throw new PlatformNotSupportedException("Windows ACL acceptance pending.");
        var attr=File.GetAttributes(path);
        if((attr&FileAttributes.ReparsePoint)!=0||attr.HasFlag(FileAttributes.Directory)!=directory||
            File.GetUnixFileMode(path)!=(directory?DirMode:PrivateMode))
            throw new InvalidOperationException("Private non-link storage required.");
    }
    private static void ValidateContext(string realm,byte[] key)
    {
        if(key.Length!=32||string.IsNullOrWhiteSpace(realm)||realm.Length>128||
            !Regex.IsMatch(realm,@"\A[A-Za-z0-9_.-]+\z"))
            throw new InvalidOperationException("Invalid backup key or realm.");
    }
    private static bool RingName(string name)=>Regex.IsMatch(name,@"\A(?:key-[0-9a-fA-F-]{36}|revocation-[A-Za-z0-9_.-]{1,100})\.xml\z");
    private static void ValidateRing(string name,byte[] bytes)
    {
        if(!RingName(name)||bytes.Length==0||bytes.Length>XmlLimit)throw new InvalidOperationException("Unsupported key ring entry.");
        using var stream=new MemoryStream(bytes,false);
        using var reader=XmlReader.Create(stream,new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,
            XmlResolver=null,MaxCharactersInDocument=XmlLimit});
        var root=XDocument.Load(reader).Root??throw new InvalidOperationException("Empty key ring XML.");
        if(name.StartsWith("key-",StringComparison.Ordinal))
        {
            if(root.Name.LocalName!="key"||!root.Descendants().Any(e=>e.Name.LocalName=="encryptedSecret")||
                root.Descendants().Any(e=>e.Name.LocalName=="masterKey"))
                throw new InvalidOperationException("Unencrypted or unsupported key entry.");
        }
        else if(root.Name.LocalName!="revocation")throw new InvalidOperationException("Unsupported revocation entry.");
    }
    private static async Task<byte[]> Read(string path,int limit,CancellationToken ct)
    {
        Private(path,false);
        await using var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
        if(file.Length<1||file.Length>limit)throw new InvalidOperationException("Backup entry size invalid.");
        var bytes=new byte[(int)file.Length];
        try
        {
            await file.ReadExactlyAsync(bytes,ct);
            if(file.ReadByte()!=-1)throw new InvalidOperationException("Backup entry changed.");
            return bytes;
        }
        catch{CryptographicOperations.ZeroMemory(bytes);throw;}
    }
    private static string Digest(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes));
    private static byte[] Associated(string realm)=>Encoding.ASCII.GetBytes("MysticEgo.Auth.Backup.v1\n"+realm);
    private static async Task Write(string path,byte[] bytes,CancellationToken ct)
    {
        await using var file=new FileStream(path,new FileStreamOptions{Mode=FileMode.CreateNew,Access=FileAccess.Write,
            Share=FileShare.None,UnixCreateMode=PrivateMode});
        await file.WriteAsync(bytes,ct);await file.FlushAsync(ct);file.Flush(true);
    }

    /// <remarks>Input snapshot and ring must be from the same stopped Auth deployment.
    /// Caller supplies a separately provisioned random 256-bit backup key, not a password.
    /// Trusted private storage and no concurrent filesystem writers required.</remarks>
    public static async Task<string> SealAsync(AuthPrivateSnapshot.Receipt snapshot,string ringPath,string privateParent,
        string realm,byte[] key,CancellationToken ct=default)
    {
        ValidateContext(realm,key);Private(privateParent,true);Private(ringPath,true);
        if(!await AuthPrivateSnapshot.VerifyAsync(snapshot,ct))throw new InvalidOperationException("Snapshot not verified.");
        var entries=new List<Entry>();byte[]? plain=null;byte[]? envelope=null;
        var directory=Path.Combine(privateParent,"auth-sealed-"+Guid.NewGuid().ToString("N"));
        var created=false;
        try
        {
            var database=await Read(snapshot.SnapshotPath,DbLimit,ct);
            entries.Add(new("auth.db",Digest(database),database));
            if(entries[0].Sha256!=snapshot.Sha256)throw new InvalidOperationException("Snapshot changed.");
            foreach(var path in Directory.EnumerateFileSystemEntries(ringPath).OrderBy(x=>x,StringComparer.Ordinal))
            {
                if(entries.Count>=129)throw new InvalidOperationException("Key ring entry limit exceeded.");
                var name=Path.GetFileName(path);
                if(!RingName(name))throw new InvalidOperationException("Unexpected key ring object.");
                var bytes=await Read(path,XmlLimit,ct);
                entries.Add(new("ring/"+name,Digest(bytes),bytes));
                ValidateRing(name,bytes);
            }
            if(!entries.Any(e=>e.Name.StartsWith("ring/key-",StringComparison.Ordinal)))
                throw new InvalidOperationException("Empty key ring.");
            plain=JsonSerializer.SerializeToUtf8Bytes(new Manifest(1,realm,Guid.NewGuid(),DateTime.UtcNow,entries.ToArray()),Json);
            if(plain.Length>EnvelopeLimit-Magic.Length-28)throw new InvalidOperationException("Backup bundle too large.");
            var nonce=RandomNumberGenerator.GetBytes(12);
            envelope=new byte[Magic.Length+28+plain.Length];
            Magic.CopyTo(envelope,0);nonce.CopyTo(envelope,Magic.Length);
            using(var aes=new AesGcm(key,16))
                aes.Encrypt(nonce,plain,envelope.AsSpan(Magic.Length+28),envelope.AsSpan(Magic.Length+12,16),Associated(realm));
            Directory.CreateDirectory(directory,DirMode);created=true;Private(directory,true);
            var output=Path.Combine(directory,"auth.backup");
            await Write(output,envelope,ct);
            return output;
        }
        catch{if(created)try{Directory.Delete(directory,true);}catch{}throw;}
        finally
        {
            foreach(var e in entries)CryptographicOperations.ZeroMemory(e.Bytes);
            if(plain!=null)CryptographicOperations.ZeroMemory(plain);
            if(envelope!=null)CryptographicOperations.ZeroMemory(envelope);
        }
    }

    public static Task<Restored> RestoreQuarantineAsync(string envelopePath,string privateParent,
        string realm,byte[] key,CancellationToken ct=default)=>
        RestoreCoreAsync(envelopePath,privateParent,realm,key,null,ct);

    // Independent authority checkpoint required for continuity assessment.
    // The returned quarantine still cannot authorize activation or override revoked grants.
    public static Task<Restored> RestoreCheckpointedQuarantineAsync(string envelopePath,string privateParent,
        string realm,byte[] key,AuthRecoveryCheckpoint.Evidence evidence,long currentGeneration,
        RSA trustedVerifier,CancellationToken ct=default)=>
        RestoreCoreAsync(envelopePath,privateParent,realm,key,
            bytes=>Task.FromResult(AuthRecoveryCheckpoint.Matches(evidence,realm,currentGeneration,trustedVerifier,bytes)),ct);

    // The challenge must be fresh, generated by the trusted recovery caller, and consumed once.
    // Fresh authority evidence is an assessment, never permission to start Auth.
    public static Task<Restored> RestoreFreshCheckpointedQuarantineAsync(string envelopePath,string privateParent,
        string realm,byte[] key,AuthRecoveryAuthority.FreshEvidence evidence,string challenge,long minimumGeneration,
        RSA trustedVerifier,CancellationToken ct=default)=>
        RestoreCoreAsync(envelopePath,privateParent,realm,key,
            bytes=>Task.FromResult(AuthRecoveryAuthority.Verify(evidence,realm,challenge,minimumGeneration,DateTimeOffset.UtcNow,trustedVerifier,bytes)),ct);

    /// <summary>Trusted online coordinator. Consume evidence against the current
    /// independent generation before decrypting; a failed restore burns the challenge.</summary>
    public static Task<Restored> RestoreSingleUseQuarantineAsync(string envelopePath,string privateParent,
        string realm,byte[] key,AuthRecoveryAuthority authority,AuthRecoveryAuthority.FreshEvidence evidence,
        string challenge,long minimumGeneration,RSA trustedVerifier,CancellationToken ct=default)=>
        RestoreCoreAsync(envelopePath,privateParent,realm,key,
            bytes=>authority.VerifyAndConsumeAsync(evidence,realm,challenge,minimumGeneration,trustedVerifier,bytes,ct),ct,evidence);

    /// <summary>Measure the exact private, offline SQLite quarantine and encrypted key ring.
    /// No sidecars or extra entries. No authority to activate. Caller must independently
    /// fence all filesystem writers, including key-ring writers, for the entire review.
    /// Does not protect against privileged concurrent file replacement.</summary>
    public static async Task<string> MeasureQuarantineAsync(Restored candidate,CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(candidate);
        if(candidate.ActivationAllowed)throw new InvalidOperationException("Quarantine required.");
        var root=Path.GetFullPath(candidate.Directory);
        var db=Path.Combine(root,"auth.db");
        var ring=Path.Combine(root,"ring");
        if(Path.GetFullPath(candidate.DatabasePath)!=db||Path.GetFullPath(candidate.KeyRingPath)!=ring)
            throw new InvalidOperationException("Unexpected quarantine paths.");
        Private(root,true);Private(ring,true);Private(db,false);
        void Layout()
        {
            if(!Directory.EnumerateFileSystemEntries(root).Select(Path.GetFileName)
                .ToHashSet(StringComparer.Ordinal).SetEquals(new[]{"auth.db","ring"}))
                throw new InvalidOperationException("Unexpected quarantine objects or SQLite sidecars.");
        }
        Layout();
        var quarantined=false;
        try
        {
            await AuthRestoreQuarantine.RejectRuntimeAsync(new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder{
                DataSource=db,Pooling=false}.ConnectionString,ct);
        }
        catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){quarantined=true;}
        if(!quarantined)throw new InvalidOperationException("Quarantine marker missing.");
        using var hash=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        hash.AppendData(Encoding.ASCII.GetBytes("mysticego.auth.quarantine-candidate.v1\n"));
        async Task Add(string name,string path,int limit,bool isRing)
        {
            var bytes=await Read(path,limit,ct);
            try
            {
                if(isRing)ValidateRing(name[5..],bytes);
                // Restricted entry names, fixed-width hexadecimal digests and newline
                // delimiters form a deterministic, unambiguous manifest.
                hash.AppendData(Encoding.ASCII.GetBytes(name+"\n"+Digest(bytes)+"\n"));
            }
            finally{CryptographicOperations.ZeroMemory(bytes);}
        }
        await Add("auth.db",db,DbLimit,false);
        var entries=Directory.EnumerateFileSystemEntries(ring).OrderBy(x=>x,StringComparer.Ordinal).ToArray();
        if(entries.Length is <1 or >128||!entries.Any(x=>Path.GetFileName(x).StartsWith("key-",StringComparison.Ordinal)))
            throw new InvalidOperationException("Invalid quarantine key ring.");
        var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach(var path in entries)
        {
            var name=Path.GetFileName(path);
            if(!RingName(name)||!names.Add(name))throw new InvalidOperationException("Unexpected quarantine ring entry.");
            await Add("ring/"+name,path,XmlLimit,true);
        }
        Layout();
        if(!entries.SequenceEqual(Directory.EnumerateFileSystemEntries(ring).OrderBy(x=>x,StringComparer.Ordinal)))
            throw new InvalidOperationException("Quarantine ring inventory changed.");
        return Convert.ToHexString(hash.GetHashAndReset());
    }

    private static async Task<Restored> RestoreCoreAsync(string envelopePath,string privateParent,
        string realm,byte[] key,Func<byte[],Task<bool>>? checkpoint,CancellationToken ct,
        AuthRecoveryAuthority.FreshEvidence? singleUseEvidence=null)
    {
        ValidateContext(realm,key);Private(privateParent,true);
        var envelope=await Read(envelopePath,EnvelopeLimit,ct);
        byte[]? plain=null;Manifest? manifest=null;string? directory=null;
        try
        {
            if(checkpoint!=null&&!await checkpoint(envelope))throw new InvalidOperationException("Recovery checkpoint rejected.");
            if(envelope.Length<=Magic.Length+28||!envelope.AsSpan(0,Magic.Length).SequenceEqual(Magic))
                throw new InvalidOperationException("Invalid backup envelope.");
            plain=new byte[envelope.Length-Magic.Length-28];
            using(var aes=new AesGcm(key,16))
                aes.Decrypt(envelope.AsSpan(Magic.Length,12),envelope.AsSpan(Magic.Length+28),
                    envelope.AsSpan(Magic.Length+12,16),plain,Associated(realm));
            manifest=JsonSerializer.Deserialize<Manifest>(plain,Json);
            if(manifest is null||manifest.Version!=1||manifest.Realm!=realm||manifest.BackupId==Guid.Empty||
                manifest.CreatedUtc.Kind!=DateTimeKind.Utc||manifest.Entries is null||manifest.Entries.Length is <2 or >129)
                throw new InvalidOperationException("Invalid backup manifest.");
            var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(var e in manifest.Entries)
            {
                if(e is null||e.Name is null||e.Bytes is null||e.Sha256!=Digest(e.Bytes)||!names.Add(e.Name))
                    throw new InvalidOperationException("Invalid backup entry.");
                if(e.Name=="auth.db")
                {if(e.Bytes.Length is <1 or >DbLimit)throw new InvalidOperationException("Invalid database size.");}
                else if(e.Name.StartsWith("ring/",StringComparison.Ordinal))ValidateRing(e.Name[5..],e.Bytes);
                else throw new InvalidOperationException("Unexpected entry.");
            }
            if(!manifest.Entries.Any(e=>e.Name=="auth.db")||
                !manifest.Entries.Any(e=>e.Name.StartsWith("ring/key-",StringComparison.Ordinal)))
                throw new InvalidOperationException("Incomplete backup.");
            directory=Path.Combine(privateParent,"auth-quarantine-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory,DirMode);Private(directory,true);
            var ring=Path.Combine(directory,"ring");Directory.CreateDirectory(ring,DirMode);Private(ring,true);
            foreach(var e in manifest.Entries)
                await Write(e.Name=="auth.db"?Path.Combine(directory,"auth.db"):Path.Combine(ring,e.Name[5..]),e.Bytes,ct);
            var db=Path.Combine(directory,"auth.db");
            if(!(await AuthMigrationPreflight.InspectAsync(db,ct)).SchemaCompatible)
                throw new InvalidOperationException("Restored database schema rejected.");
            // Mark only the new quarantine copy, never the source or encrypted envelope.
            await AuthRestoreQuarantine.MarkAsync(db,ct);
            var candidate=new Restored(directory,db,ring,false);
            var measured=await MeasureQuarantineAsync(candidate,ct);
            return candidate with{CandidateSha256=measured,SingleUseEvidence=singleUseEvidence};
        }
        catch{if(directory!=null)try{Directory.Delete(directory,true);}catch{}throw;}
        finally
        {
            CryptographicOperations.ZeroMemory(envelope);
            if(plain!=null)CryptographicOperations.ZeroMemory(plain);
            if(manifest?.Entries!=null)foreach(var e in manifest.Entries)
                if(e?.Bytes!=null)CryptographicOperations.ZeroMemory(e.Bytes);
        }
    }
}
