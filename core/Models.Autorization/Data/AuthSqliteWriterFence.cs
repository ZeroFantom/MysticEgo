using Microsoft.Data.Sqlite;

namespace Models.Autorization.Data;

/// <summary>Cooperative SQLite writer fence using BEGIN IMMEDIATE on an existing local file.
/// No data mutation. Only protects SQLite writers on that file while held; not a host/process fence,
/// not a cutover authorization, and not protection against path replacement or external file writes.</summary>
public sealed class AuthSqliteWriterFence:IAsyncDisposable
{
    private readonly SqliteConnection connection;
    private readonly SqliteTransaction transaction;
    private int disposed;
    private AuthSqliteWriterFence(SqliteConnection connection,SqliteTransaction transaction)
    {this.connection=connection;this.transaction=transaction;}

    public static async Task<AuthSqliteWriterFence> AcquireAsync(string path,CancellationToken ct=default)
    {
        if(OperatingSystem.IsWindows())throw new PlatformNotSupportedException("Windows fence storage acceptance pending.");
        if(!File.Exists(path))throw new InvalidOperationException("Existing local SQLite required.");
        path=Path.GetFullPath(path);
        if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0||
            File.GetUnixFileMode(path)!=(UnixFileMode.UserRead|UnixFileMode.UserWrite))
            throw new InvalidOperationException("Private non-link SQLite required.");
        var conn=new SqliteConnection(new SqliteConnectionStringBuilder{DataSource=path,
            Mode=SqliteOpenMode.ReadWrite,Pooling=false,DefaultTimeout=1}.ConnectionString);
        SqliteTransaction? tx=null;
        try
        {
            await conn.OpenAsync(ct);ct.ThrowIfCancellationRequested();
            // BEGIN IMMEDIATE acquires the writer reservation without modifying tables.
            tx=conn.BeginTransaction(deferred:false);
            ct.ThrowIfCancellationRequested();
            return new(conn,tx);
        }
        catch
        {
            if(tx!=null)await tx.DisposeAsync();
            await conn.DisposeAsync();throw;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if(Interlocked.Exchange(ref disposed,1)!=0)return;
        try{await transaction.RollbackAsync();}
        finally{try{await transaction.DisposeAsync();}finally{await connection.DisposeAsync();}}
    }
}
