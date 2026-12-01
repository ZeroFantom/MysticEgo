using Microsoft.Data.Sqlite;
using Models.Commands.SignalR.Clients;

namespace MysticEgo.Distributed;

/// <summary>Agent-local replay ledger. Shared by all hub connections on one
/// installation, with no arguments, credentials or command output stored.</summary>
public sealed class SqliteExecutionReplayLedger:IExecutionLifecycleLedger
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
        // Additive upgrade. Existing reservations remain blocked; never infer a past outcome.
        cmd.CommandText="PRAGMA synchronous=FULL";
        cmd.ExecuteNonQuery();
        using var tx=db.BeginTransaction();
        cmd.Transaction=tx;
        cmd.CommandText="SELECT COUNT(*) FROM pragma_table_info('execution_reservations') WHERE name='state'";
        if(Convert.ToInt64(cmd.ExecuteScalar())==0)
        {
            cmd.CommandText="ALTER TABLE execution_reservations ADD COLUMN state TEXT NOT NULL DEFAULT 'reserved'";
            cmd.ExecuteNonQuery();
            // The old schema recorded IDs only: prior execution outcome is unknown.
            cmd.CommandText="UPDATE execution_reservations SET state='unknown'";
            cmd.ExecuteNonQuery();
        }
        cmd.CommandText="SELECT COUNT(*) FROM pragma_table_info('execution_reservations') WHERE name='cancel_requested'";
        if(Convert.ToInt64(cmd.ExecuteScalar())==0)
        {
            cmd.CommandText="ALTER TABLE execution_reservations ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0";
            cmd.ExecuteNonQuery();
        }
        tx.Commit();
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
                execution_id TEXT PRIMARY KEY NOT NULL,
                state TEXT NOT NULL DEFAULT 'reserved',
                cancel_requested INTEGER NOT NULL DEFAULT 0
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

    private async Task<int> ChangeAsync(Guid executionId,string sql,string? outcome,CancellationToken ct)
    {
        if(executionId==Guid.Empty)throw new ArgumentException("Execution ID required.");
        ct.ThrowIfCancellationRequested();
        await using var db=new SqliteConnection(connectionString);
        await db.OpenAsync(ct);
        await using var sync=db.CreateCommand();
        sync.CommandText="PRAGMA synchronous=FULL";
        await sync.ExecuteNonQueryAsync(ct);
        await using var cmd=db.CreateCommand();
        cmd.CommandText=sql;
        cmd.Parameters.AddWithValue("$id",executionId.ToString("D"));
        if(outcome is not null)cmd.Parameters.AddWithValue("$state",outcome);
        return await cmd.ExecuteNonQueryAsync(ct);
    }

    public async Task<bool> TryStartAsync(Guid executionId,CancellationToken ct)
        =>await ChangeAsync(executionId,
            "UPDATE execution_reservations SET state='running' WHERE execution_id=$id AND state='reserved' AND cancel_requested=0",
            null,ct)==1;

    public async Task RecordOutcomeAsync(Guid executionId,ExecutionLedgerOutcome outcome,CancellationToken ct)
    {
        var state=outcome switch
        {
            ExecutionLedgerOutcome.ReturnedSuccess=>"returned_success",
            ExecutionLedgerOutcome.ReturnedFailure=>"returned_failure",
            ExecutionLedgerOutcome.ReturnedAfterCancellation=>"returned_after_cancellation",
            ExecutionLedgerOutcome.Unknown=>"unknown",
            _=>throw new ArgumentOutOfRangeException(nameof(outcome))
        };
        if(await ChangeAsync(executionId,
            "UPDATE execution_reservations SET state=$state WHERE execution_id=$id AND state='running'",state,ct)!=1)
            throw new InvalidOperationException("Execution outcome transition rejected.");
    }

    public async Task RecordCancellationAsync(Guid executionId,bool activeLease,CancellationToken ct)
    {
        // Early cancellation inserts a permanent tombstone. An unknown ID on
        // another connection must not modify an already reserved execution.
        var sql=activeLease
            ?"INSERT INTO execution_reservations(execution_id,state,cancel_requested) VALUES($id,'start_blocked',1) ON CONFLICT(execution_id) DO UPDATE SET cancel_requested=1 WHERE state IN ('reserved','running')"
            :"INSERT INTO execution_reservations(execution_id,state,cancel_requested) VALUES($id,'start_blocked',1) ON CONFLICT(execution_id) DO NOTHING";
        await ChangeAsync(executionId,sql,null,ct);
    }
}
