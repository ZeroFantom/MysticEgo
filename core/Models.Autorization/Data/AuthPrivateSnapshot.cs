using Microsoft.Data.Sqlite;
using System.Security.Cryptography;

namespace Models.Autorization.Data;

/// <summary>Local Linux/Unix private snapshot foundation. No remote upload, encryption claim,
/// source mutation, key export, or restore into an existing deployment.</summary>
public static class AuthPrivateSnapshot
{
    private const UnixFileMode DirectoryMode=UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute;
    private const UnixFileMode FileModePrivate=UnixFileMode.UserRead|UnixFileMode.UserWrite;
    public sealed record Receipt(string SnapshotPath,string Sha256,bool SchemaCompatible,bool RestoreReady);
    private static void Private(string path,UnixFileMode expected,bool directory)
    {
        var attr=File.GetAttributes(path);
        if((attr&FileAttributes.ReparsePoint)!=0||attr.HasFlag(FileAttributes.Directory)!=directory||
            File.GetUnixFileMode(path)!=expected)
            throw new InvalidOperationException("Private non-link snapshot storage required.");
    }
    private static SqliteConnection Open(string path,SqliteOpenMode mode)=>new(new SqliteConnectionStringBuilder{
        DataSource=path,Mode=mode,Pooling=false,DefaultTimeout=5}.ConnectionString);
    private static async Task<string> Hash(string path,CancellationToken ct)
    {
        await using var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
        return Convert.ToHexString(await SHA256.HashDataAsync(file,ct));
    }
    /// <remarks>Operator must provide a trusted private parent, stop writers for migration,
    /// and arrange encrypted storage. The receipt belongs in protected operator storage, not logs.</remarks>
    // Offline rehearsal helper: keep the SQLite write reservation throughout snapshot creation.
    // Releasing this reservation does NOT authorize switching a live service to another database.
    public static async Task<Receipt> CreateFencedAsync(string sourcePath,string privateParent,CancellationToken ct=default)
    {
        await using var fence=await AuthSqliteWriterFence.AcquireAsync(sourcePath,ct);
        return await CreateAsync(sourcePath,privateParent,ct);
    }

    public static async Task<Receipt> CreateAsync(string sourcePath,string privateParent,CancellationToken ct=default)
    {
        if(OperatingSystem.IsWindows())throw new PlatformNotSupportedException("Windows ACL backup acceptance pending.");
        if(!File.Exists(sourcePath)||!Directory.Exists(privateParent))throw new InvalidOperationException("Existing source and private parent required.");
        sourcePath=Path.GetFullPath(sourcePath);privateParent=Path.GetFullPath(privateParent);
        Private(privateParent,DirectoryMode,true);
        Private(sourcePath,FileModePrivate,false);
        var directory=Path.Combine(privateParent,"auth-snapshot-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory,DirectoryMode);
        Private(directory,DirectoryMode,true);
        var path=Path.Combine(directory,"auth.db");
        try
        {
            ct.ThrowIfCancellationRequested();
            await using(var file=new FileStream(path,new FileStreamOptions{
                Mode=FileMode.CreateNew,Access=FileAccess.Write,Share=FileShare.None,UnixCreateMode=FileModePrivate}))
                await file.FlushAsync(ct);
            Private(path,FileModePrivate,false);
            await using(var source=Open(sourcePath,SqliteOpenMode.ReadOnly))
            await using(var copy=Open(path,SqliteOpenMode.ReadWrite))
            {
                await source.OpenAsync(ct);await copy.OpenAsync(ct);
                // SQLite backup includes committed WAL contents; not a file copy of a live DB.
                source.BackupDatabase(copy);
                // Backup may preserve WAL header from source. Seal the destination as a standalone DB.
                await using var seal=copy.CreateCommand();
                seal.CommandText="PRAGMA journal_mode=DELETE";
                if(!string.Equals(Convert.ToString(await seal.ExecuteScalarAsync(ct)),"delete",StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Snapshot journal mode could not be sealed.");
            }
            ct.ThrowIfCancellationRequested();
            Private(path,FileModePrivate,false);
            if(File.Exists(path+"-wal")||File.Exists(path+"-shm")||File.Exists(path+"-journal"))
                throw new InvalidOperationException("Snapshot has unsealed sidecars.");
            var report=await AuthMigrationPreflight.InspectAsync(path,ct);
            if(File.Exists(path+"-wal")||File.Exists(path+"-shm")||File.Exists(path+"-journal"))
                throw new InvalidOperationException("Snapshot inspection created sidecars.");
            var digest=await Hash(path,ct);
            return new(path,digest,report.SchemaCompatible,false);
        }
        catch
        {
            // Only delete the newly created owned directory. Do not touch the source.
            try{Directory.Delete(directory,true);}catch{}
            throw;
        }
    }

    public static async Task<bool> VerifyAsync(Receipt receipt,CancellationToken ct=default)
    {
        if(OperatingSystem.IsWindows())return false;
        try
        {
            Private(Path.GetDirectoryName(receipt.SnapshotPath)!,DirectoryMode,true);
            Private(receipt.SnapshotPath,FileModePrivate,false);
            if(File.Exists(receipt.SnapshotPath+"-wal")||File.Exists(receipt.SnapshotPath+"-shm")||
                File.Exists(receipt.SnapshotPath+"-journal"))return false;
            var actual=await Hash(receipt.SnapshotPath,ct);
            if(receipt.Sha256.Length!=64||!CryptographicOperations.FixedTimeEquals(
                Convert.FromHexString(receipt.Sha256),Convert.FromHexString(actual)))return false;
            var report=await AuthMigrationPreflight.InspectAsync(receipt.SnapshotPath,ct);
            return report.SchemaCompatible&&receipt.SchemaCompatible&&!receipt.RestoreReady;
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
        catch(Exception){return false;}
    }
}
