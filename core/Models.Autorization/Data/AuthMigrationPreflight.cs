using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using System.Data.Common;

namespace Models.Autorization.Data;

/// <summary>Read-only schema reconnaissance. Never creates or upgrades a source, exports rows,
/// connects to a PostgreSQL server, or certifies readiness to switch databases.</summary>
public static class AuthMigrationPreflight
{
    public sealed record TableContract(string Table,string[] Columns,string[] PrimaryKey,
        string[] SqliteTypes,string[] PostgresTypes);
    public sealed record Finding(string Code,string? KnownTable=null,int Count=1);
    public sealed record Report(int SchemaVersion,string Mode,bool SchemaCompatible,bool TransferReady,
        int ExpectedTables,int ActualTables,TableContract[] Contracts,Finding[] Findings,string[] RemainingGates);

    public static TableContract[] Contracts()
    {
        using var sqlite=new AuthDbContext(new DbContextOptionsBuilder<AuthDbContext>()
            .UseSqlite("Data Source=:memory:").Options);
        // Model compilation only: never opens a destination connection.
        using var postgres=new AuthDbContext(new DbContextOptionsBuilder<AuthDbContext>()
            .UseNpgsql("Host=127.0.0.1;Database=metadata_only;Username=metadata_only").Options);
        var left=sqlite.Model.GetRelationalModel().Tables.ToDictionary(t=>t.Name,StringComparer.Ordinal);
        var right=postgres.Model.GetRelationalModel().Tables.ToDictionary(t=>t.Name,StringComparer.Ordinal);
        if(!left.Keys.ToHashSet(StringComparer.Ordinal).SetEquals(right.Keys))
            throw new InvalidOperationException("Auth provider table contract mismatch.");
        return left.Values.OrderBy(t=>t.Name,StringComparer.Ordinal).Select(table=>
        {
            var other=right[table.Name];
            if(table.Schema is not null||other.Schema is not null)throw new InvalidOperationException("Unexpected explicit Auth schema.");
            var columns=table.Columns.OrderBy(c=>c.Name,StringComparer.Ordinal).ToArray();
            var target=other.Columns.ToDictionary(c=>c.Name,StringComparer.Ordinal);
            if(!columns.Select(c=>c.Name).ToHashSet(StringComparer.Ordinal).SetEquals(target.Keys))
                throw new InvalidOperationException("Auth provider column contract mismatch.");
            var pk=table.PrimaryKey?.Columns.Select(c=>c.Name).ToArray()??[];
            if(pk.Length==0||!pk.SequenceEqual(other.PrimaryKey?.Columns.Select(c=>c.Name)??[],StringComparer.Ordinal))
                throw new InvalidOperationException("Auth provider primary key contract mismatch.");
            if(columns.Any(c=>c.IsNullable!=target[c.Name].IsNullable))
                throw new InvalidOperationException("Auth provider nullability mismatch.");
            return new TableContract(table.Name,columns.Select(c=>c.Name).ToArray(),pk,
                columns.Select(c=>c.StoreType).ToArray(),columns.Select(c=>target[c.Name].StoreType).ToArray());
        }).ToArray();
    }

    // Historical AccountSecuritySchema DDL uses these exact declared types.
    // Do not accept arbitrary SQLite affinity matches or wider varchar declarations.
    private static bool CompatibleType(string actual,string sqlite,string postgres)
    {
        if(actual.Equals(sqlite,StringComparison.OrdinalIgnoreCase))return true;
        if(sqlite=="INTEGER"&&postgres=="bigint"&&actual.Equals("bigint",StringComparison.OrdinalIgnoreCase))return true;
        if(sqlite=="TEXT"&&postgres.StartsWith("character varying(",StringComparison.Ordinal)&&
            actual.Equals("varchar"+postgres["character varying".Length..],StringComparison.OrdinalIgnoreCase))return true;
        return false;
    }

    private static string Quote(string value)=>"\""+value.Replace("\"","\"\"")+"\"";
    private static SqliteCommand Command(SqliteConnection source,SqliteTransaction tx,string sql)
    {
        var cmd=source.CreateCommand();cmd.Transaction=tx;cmd.CommandText=sql;return cmd;
    }

    public static async Task<Report> InspectAsync(string sourcePath,CancellationToken ct=default)
    {
        if(string.IsNullOrWhiteSpace(sourcePath)||!File.Exists(sourcePath))
            throw new InvalidOperationException("Existing Auth SQLite file required.");
        var contracts=Contracts();
        var expected=contracts.ToDictionary(t=>t.Table,StringComparer.Ordinal);
        var findings=new List<Finding>();
        await using var source=new SqliteConnection(new SqliteConnectionStringBuilder{
            DataSource=Path.GetFullPath(sourcePath),Mode=SqliteOpenMode.ReadOnly,Pooling=false,DefaultTimeout=5
        }.ConnectionString);
        await source.OpenAsync(ct);
        await using var tx=source.BeginTransaction(deferred:true);
        // One read snapshot. Never use EnsureCreated, migrations, repair pragmas or writable connection.
        await using(var cmd=Command(source,tx,"PRAGMA quick_check"))
        await using(var rows=await cmd.ExecuteReaderAsync(ct))
        {
            var ok=await rows.ReadAsync(ct)&&rows.GetString(0)=="ok"&&!await rows.ReadAsync(ct);
            if(!ok)findings.Add(new("integrity-check-failed"));
        }
        var actual=new HashSet<string>(StringComparer.Ordinal);var unsupported=0;
        await using(var cmd=Command(source,tx,"SELECT name,type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND type <> 'index'"))
        await using(var rows=await cmd.ExecuteReaderAsync(ct))
            while(await rows.ReadAsync(ct))
                if(rows.GetString(1)=="table")actual.Add(rows.GetString(0));else unsupported++;
        if(unsupported>0)findings.Add(new("unsupported-source-object",Count:unsupported));
        var unknown=actual.Count(n=>!expected.ContainsKey(n));
        if(unknown>0)findings.Add(new("unmapped-source-table",Count:unknown));
        foreach(var table in contracts)
        {
            ct.ThrowIfCancellationRequested();
            if(!actual.Contains(table.Table)){findings.Add(new("missing-table",table.Table));continue;}
            var columns=new Dictionary<string,(string Type,int KeyOrder,int Hidden)>(StringComparer.Ordinal);
            await using(var cmd=Command(source,tx,"PRAGMA table_xinfo("+Quote(table.Table)+")"))
            await using(var rows=await cmd.ExecuteReaderAsync(ct))
                while(await rows.ReadAsync(ct))
                    columns.Add(rows.GetString(1),(rows.GetString(2),rows.GetInt32(5),rows.GetInt32(6)));
            var missing=table.Columns.Count(c=>!columns.ContainsKey(c));
            var extra=columns.Keys.Count(c=>!table.Columns.Contains(c,StringComparer.Ordinal));
            if(missing>0)findings.Add(new("missing-column",table.Table,missing));
            if(extra>0)findings.Add(new("unmapped-column",table.Table,extra));
            var typeMismatches=table.Columns.Select((name,i)=>(name,i)).Count(c=>columns.TryGetValue(c.name,out var v)&&
                (!CompatibleType(v.Type,table.SqliteTypes[c.i],table.PostgresTypes[c.i])||v.Hidden!=0));
            if(typeMismatches>0)findings.Add(new("column-storage-type-mismatch",table.Table,typeMismatches));
            var key=columns.Where(c=>c.Value.KeyOrder>0).OrderBy(c=>c.Value.KeyOrder).Select(c=>c.Key);
            if(!key.SequenceEqual(table.PrimaryKey,StringComparer.Ordinal))
                findings.Add(new("primary-key-mismatch",table.Table));
        }
        // Do not export offending row IDs, table names outside the model, values or raw SQL errors.
        try
        {
            await using var cmd=Command(source,tx,"PRAGMA foreign_key_check");
            await using var rows=await cmd.ExecuteReaderAsync(ct);
            if(await rows.ReadAsync(ct))findings.Add(new("foreign-key-violation"));
        }
        catch(SqliteException){findings.Add(new("foreign-key-check-unavailable"));}
        await tx.RollbackAsync(ct);
        return new(1,"read-only-schema-preflight",findings.Count==0,false,contracts.Length,actual.Count,contracts,findings.ToArray(),
            ["offline-writer-fence-and-private-backup","typed-row-transfer-and-destination-constraints","timestamp-and-sequence-verification",
             "canonical-row-checksums-and-reference-reconciliation","auth-keyring-and-revocation-continuity","cutover-and-restore-acceptance"]);
    }
}
