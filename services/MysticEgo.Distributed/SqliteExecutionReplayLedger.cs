using Microsoft.Data.Sqlite;
using Models.Commands.SignalR.Clients;

namespace MysticEgo.Distributed;

/// <summary>Agent-local replay ledger. Shared by all hub connections on one
/// installation, with no arguments, credentials or command output stored.</summary>
public sealed class SqliteExecutionReplayLedger:IExecutionReplayLedger
{
    private readonly string connectionString;

    public SqliteExecutionReplayLedger(string path)
    {
        if(string.IsNullOrWhiteSpace(path))throw new ArgumentException("Execution ledger path required.");
        path=Path.GetFullPath(path);
        connectionString=new SqliteConnectionStringBuilder
        {
            DataSource=path,Mode=SqliteOpenMode.ReadWrite,DefaultTimeout=3,Pooling=false
        }.ToString();
        // Provision only explicitly. A missing or corrupt ledger on startup
        // is not permission to forget all previously accepted commands.
        using var db=new SqliteConnection(connectionString);
        db.Open();
        using var cmd=db.CreateCommand();
        cmd.CommandText="SELECT execution_id FROM execution_reservations LIMIT 0";
        using(var reader=cmd.ExecuteReader()){}
        cmd.CommandText="SELECT COUNT(*) FROM pragma_table_info('execution_reservations') WHERE name='execution_id' AND pk=1 AND [notnull]=1";
        if(Convert.ToInt64(cmd.ExecuteScalar())!=1)
            throw new InvalidOperationException("Invalid execution ledger schema.");
    }

    public static void InitializeNew(string path)
    {
        if(string.IsNullOrWhiteSpace(path))throw new ArgumentException("Execution ledger path required.");
        path=Path.GetFullPath(path);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        // FileMode.CreateNew refuses accidental replacement of an existing ledger.
        using(var file=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            file.Flush(true);
        using var db=new SqliteConnection(new SqliteConnectionStringBuilder
        {DataSource=path,Mode=SqliteOpenMode.ReadWrite,DefaultTimeout=3,Pooling=false}.ToString());
        db.Open();
        using var cmd=db.CreateCommand();
        cmd.CommandText="""
            PRAGMA synchronous=FULL;
            CREATE TABLE execution_reservations(
                execution_id TEXT PRIMARY KEY NOT NULL
            ) WITHOUT ROWID;
            """;
        cmd.ExecuteNonQuery();
    }

    public async Task<bool> TryReserveAsync(Guid executionId,CancellationToken ct)
    {
        if(executionId==Guid.Empty)return false;
        ct.ThrowIfCancellationRequested();
        await using var db=new SqliteConnection(connectionString);
        await db.OpenAsync(ct);
        await using(var sync=db.CreateCommand())
        {
            sync.CommandText="PRAGMA synchronous=FULL";
            await sync.ExecuteNonQueryAsync(ct);
        }
        await using var cmd=db.CreateCommand();
        cmd.CommandText="INSERT INTO execution_reservations(execution_id) VALUES($id) ON CONFLICT(execution_id) DO NOTHING";
        cmd.Parameters.AddWithValue("$id",executionId.ToString("D"));
        var changed=await cmd.ExecuteNonQueryAsync(ct);
        ct.ThrowIfCancellationRequested();
        return changed==1;
    }
}
