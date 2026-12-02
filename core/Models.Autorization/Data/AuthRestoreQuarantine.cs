using Microsoft.Data.Sqlite;

namespace Models.Autorization.Data;

/// <summary>Durable, fail-closed marker on a restored SQLite copy. Prevents accidental
/// startup or ordinary schema transfer even if the quarantined file is renamed.
/// Not a protection against a privileged administrator, older binaries, raw database
/// editing or uncoordinated filesystem replacement. No activation API.</summary>
public static class AuthRestoreQuarantine
{
    private const string Table="mysticego_restore_quarantine";
    public const string StartupDenied="Restored Auth database is quarantined; activation is not authorized.";

    internal static async Task MarkAsync(string path,CancellationToken ct)
    {
        await using var db=new SqliteConnection(new SqliteConnectionStringBuilder{
            DataSource=path,Mode=SqliteOpenMode.ReadWrite,Pooling=false,DefaultTimeout=3}.ConnectionString);
        await db.OpenAsync(ct);
        await using var tx=db.BeginTransaction(deferred:false);
        await using var cmd=db.CreateCommand();
        cmd.Transaction=tx;
        // An unknown table intentionally blocks the ordinary migration/snapshot
        // preflight. Quarantine inspection is possible through read-only model queries.
        cmd.CommandText="CREATE TABLE "+Table+" (id INTEGER NOT NULL PRIMARY KEY CHECK(id=1)); INSERT INTO "+Table+" VALUES(1);";
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
    }

    /// <summary>Check before runtime initialization, schema/seed or opening the
    /// independent runtime write window. Existing supported databases are read-only
    /// probed. A new ordinary file remains the responsibility of normal initialization.</summary>
    public static async Task RejectRuntimeAsync(string connectionString,CancellationToken ct=default)
    {
        // Match the existing Authorization framework's provider selection.
        if(connectionString.Contains("Host=",StringComparison.OrdinalIgnoreCase))return;
        var options=new SqliteConnectionStringBuilder(connectionString);
        var source=options.DataSource;
        if(options.Mode==SqliteOpenMode.Memory||source==":memory:"||string.IsNullOrEmpty(source))return;
        var uri=source.StartsWith("file:",StringComparison.OrdinalIgnoreCase);
        // File URI paths can carry SQLite options and cannot reliably be resolved by
        // File.Exists. Require a read-only probe for these; absent/unreadable URIs fail closed.
        if(!uri&&!File.Exists(Path.GetFullPath(source)))return;
        options.Mode=SqliteOpenMode.ReadOnly;
        options.Pooling=false;
        options.Cache=SqliteCacheMode.Private;
        options.DefaultTimeout=3;
        await using var db=new SqliteConnection(options.ConnectionString);
        await db.OpenAsync(ct);
        await using var cmd=db.CreateCommand();
        cmd.CommandText="SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name=@name COLLATE NOCASE)";
        cmd.Parameters.AddWithValue("@name",Table);
        if(Convert.ToInt64(await cmd.ExecuteScalarAsync(ct))!=0)
            throw new InvalidOperationException(StartupDenied);
    }
}
