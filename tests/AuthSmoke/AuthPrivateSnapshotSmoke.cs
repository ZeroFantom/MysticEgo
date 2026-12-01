using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using System.Security.Cryptography;

internal static class AuthPrivateSnapshotSmoke
{
    public static async Task Run()
    {
        if(OperatingSystem.IsWindows())return;
        var dir=Directory.CreateTempSubdirectory("auth-snapshot-fixture-").FullName;
        try
        {
            File.SetUnixFileMode(dir,UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute);
            var path=Path.Combine(dir,"source.db");
            var options=new DbContextOptionsBuilder<AuthDbContext>().UseSqlite(new SqliteConnectionStringBuilder{
                DataSource=path,Pooling=false}.ConnectionString).Options;
            await using(var db=new AuthDbContext(options))
            {
                await db.Database.EnsureCreatedAsync();
                db.Users.Add(new User{Login="fixture",PasswordHash="fixture",IsActive=false});
                await db.SaveChangesAsync();
            }
            File.SetUnixFileMode(path,UnixFileMode.UserRead|UnixFileMode.UserWrite);
            var before=SHA256.HashData(File.ReadAllBytes(path));
            await using(var competing=new SqliteConnection(new SqliteConnectionStringBuilder{
                DataSource=path,Mode=SqliteOpenMode.ReadWrite,Pooling=false,DefaultTimeout=1}.ConnectionString))
            {
                await competing.OpenAsync();
                await using(var fence=await AuthSqliteWriterFence.AcquireAsync(path))
                {
                    await using var write=competing.CreateCommand();write.CommandText="UPDATE users SET \"IsActive\"=1";
                    var denied=false;
                    try{await write.ExecuteNonQueryAsync();}
                    catch(SqliteException e) when(e.SqliteErrorCode is 5 or 6){denied=true;}
                    if(!denied)throw new Exception("Concurrent SQLite writer passed fence.");
                }
                // A no-op write after release proves lock cleanup, without reactivating the account.
                await using var after=competing.CreateCommand();after.CommandText="UPDATE users SET \"IsActive\"=0 WHERE 1=0";
                await after.ExecuteNonQueryAsync();
            }
            before=SHA256.HashData(File.ReadAllBytes(path));
            var receipt=await AuthPrivateSnapshot.CreateFencedAsync(path,dir);
            if(!receipt.SchemaCompatible)throw new Exception("Snapshot schema mismatch.");
            if(receipt.RestoreReady)throw new Exception("Snapshot unexpectedly restore-ready.");
            if(File.Exists(receipt.SnapshotPath+"-wal")||File.Exists(receipt.SnapshotPath+"-shm"))throw new Exception("Snapshot retained WAL sidecars.");
            if(!await AuthPrivateSnapshot.VerifyAsync(receipt))throw new Exception("Private snapshot receipt verification failed.");
            if(!before.SequenceEqual(SHA256.HashData(File.ReadAllBytes(path))))throw new Exception("Snapshot changed source.");
            await using(var copy=new AuthDbContext(new DbContextOptionsBuilder<AuthDbContext>().UseSqlite(
                new SqliteConnectionStringBuilder{DataSource=receipt.SnapshotPath,Mode=SqliteOpenMode.ReadOnly,Pooling=false}.ConnectionString).Options))
                if(await copy.Users.CountAsync()!=1||await copy.Users.AnyAsync(u=>u.IsActive))
                    throw new Exception("Snapshot lost disabled account.");
            File.SetUnixFileMode(receipt.SnapshotPath,UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.GroupRead);
            if(await AuthPrivateSnapshot.VerifyAsync(receipt))throw new Exception("Shared snapshot accepted.");
            File.SetUnixFileMode(receipt.SnapshotPath,UnixFileMode.UserRead|UnixFileMode.UserWrite);
            await using(var file=File.Open(receipt.SnapshotPath,FileMode.Append))file.WriteByte(0);
            if(await AuthPrivateSnapshot.VerifyAsync(receipt))throw new Exception("Tampered snapshot accepted.");
            var publicParent=Directory.CreateDirectory(Path.Combine(dir,"shared")).FullName;
            File.SetUnixFileMode(publicParent,UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute|UnixFileMode.GroupRead);
            var rejected=false;
            try{await AuthPrivateSnapshot.CreateAsync(path,publicParent);}catch(InvalidOperationException){rejected=true;}
            if(!rejected||Directory.EnumerateFileSystemEntries(publicParent).Any())throw new Exception("Shared parent accepted.");
            Console.WriteLine("Auth private snapshot smoke passed (read-only backup, permissions, checksum, disabled account, tamper rejection)");
        }
        finally{Directory.Delete(dir,true);}
    }
}
