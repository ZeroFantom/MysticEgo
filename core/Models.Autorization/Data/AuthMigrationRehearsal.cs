using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using Npgsql;
using NpgsqlTypes;

namespace Models.Autorization.Data;

/// <summary>Transfer rehearsals on immutable fixtures and a disposable CI database.</summary>
public static class AuthMigrationRehearsal
{
    public sealed record TableResult(string Table,int Rows);
    public sealed record Report(string Mode,TableResult[] Tables,int SequencesChecked,bool ValuesMatched,bool TransferReady);
    private sealed record Column(string Name,NpgsqlDbType Type,bool Nullable);
    private sealed record Table(string Name,Column[] Columns,string[] Key,string[] Parents);
    private static string Q(string value)=>"\""+value.Replace("\"","\"\"")+"\"";
    private static NpgsqlDbType PgType(string storeType)=>storeType.Split('(')[0].Trim() switch
    {
        "uuid"=>NpgsqlDbType.Uuid,"text" or "character varying" or "varchar"=>NpgsqlDbType.Text,
        "integer"=>NpgsqlDbType.Integer,"bigint"=>NpgsqlDbType.Bigint,"smallint"=>NpgsqlDbType.Smallint,
        "boolean"=>NpgsqlDbType.Boolean,"bytea"=>NpgsqlDbType.Bytea,
        "timestamp with time zone"=>NpgsqlDbType.TimestampTz,
        "double precision"=>NpgsqlDbType.Double,"real"=>NpgsqlDbType.Real,
        _=>throw new InvalidOperationException("Unsupported PostgreSQL transfer type.")
    };
    private static Table[] Plan(AuthDbContext db)
    {
        var pending=db.Model.GetRelationalModel().Tables.ToDictionary(t=>t.Name,t=>new Table(t.Name,
            t.Columns.OrderBy(c=>c.Name,StringComparer.Ordinal).Select(c=>new Column(c.Name,PgType(c.StoreType),c.IsNullable)).ToArray(),
            t.PrimaryKey?.Columns.Select(c=>c.Name).ToArray()??[],
            t.ForeignKeyConstraints.Select(f=>f.PrincipalTable.Name).Distinct(StringComparer.Ordinal).ToArray()),StringComparer.Ordinal);
        var ordered=new List<Table>();
        while(pending.Count>0)
        {
            var next=pending.Values.Where(t=>t.Parents.All(p=>ordered.Any(x=>x.Name==p)))
                .OrderBy(t=>t.Name,StringComparer.Ordinal).FirstOrDefault();
            if(next is null||next.Key.Length==0)throw new InvalidOperationException("Unsupported FK dependency or key.");
            ordered.Add(next);pending.Remove(next.Name);
        }
        return ordered.ToArray();
    }
    private static DateTime ReadUtc(string value)
    {
        if(!DateTime.TryParseExact(value,new[]{"yyyy-MM-dd HH:mm:ss","yyyy-MM-dd HH:mm:ss.FFFFFFF"},
            CultureInfo.InvariantCulture,DateTimeStyles.None,out var date)||date.Ticks%10!=0||
            date==DateTime.MinValue||date==DateTime.MaxValue)
            throw new InvalidOperationException("Unsupported UTC timestamp precision or format.");
        return DateTime.SpecifyKind(date,DateTimeKind.Utc);
    }
    private static object? ConvertValue(object value,Column c,bool sqlite)
    {
        if(value==DBNull.Value)return c.Nullable?null:throw new InvalidOperationException("Required NULL.");
        return c.Type switch
        {
            NpgsqlDbType.Uuid when sqlite&&value is string s&&Guid.TryParseExact(s,"D",out var id)=>id,
            NpgsqlDbType.Uuid when !sqlite&&value is Guid id=>id,
            NpgsqlDbType.Text when value is string s&&!s.Contains('\0')=>s,
            NpgsqlDbType.Integer when sqlite&&value is long n=>checked((int)n),
            NpgsqlDbType.Integer when !sqlite&&value is int n=>n,
            NpgsqlDbType.Bigint when value is long n=>n,
            NpgsqlDbType.Smallint when sqlite&&value is long n=>checked((short)n),
            NpgsqlDbType.Smallint when !sqlite&&value is short n=>n,
            NpgsqlDbType.Boolean when sqlite&&value is long n&&(n==0||n==1)=>n==1,
            NpgsqlDbType.Boolean when !sqlite&&value is bool b=>b,
            NpgsqlDbType.Bytea when value is byte[] bytes=>bytes,
            NpgsqlDbType.TimestampTz when sqlite&&value is string s=>ReadUtc(s),
            NpgsqlDbType.TimestampTz when !sqlite&&value is DateTime d&&d.Kind==DateTimeKind.Utc=>d,
            NpgsqlDbType.Double when value is double d&&double.IsFinite(d)=>d,
            NpgsqlDbType.Real when sqlite&&value is double d&&double.IsFinite(d)&&(double)(float)d==d=>(float)d,
            NpgsqlDbType.Real when !sqlite&&value is float f&&float.IsFinite(f)=>f,
            _=>throw new InvalidOperationException("Unsupported or lossy transfer value.")
        };
    }
    private static object?[] Row(System.Data.Common.DbDataReader reader,Table table,bool sqlite)=>
        table.Columns.Select((c,i)=>ConvertValue(reader.GetValue(i),c,sqlite)).ToArray();
    private static string Hash(byte[] key,object?[] row)=>
        Convert.ToHexString(HMACSHA256.HashData(key,JsonSerializer.SerializeToUtf8Bytes(row)));
    private static async Task<long> Scalar(NpgsqlConnection target,NpgsqlTransaction tx,string sql,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand(sql,target,tx);
        return Convert.ToInt64(await cmd.ExecuteScalarAsync(ct),CultureInfo.InvariantCulture);
    }
    private static async Task<TableResult> Copy(SqliteConnection source,SqliteTransaction read,
        NpgsqlConnection target,NpgsqlTransaction tx,Table table,byte[] key,CancellationToken ct)
    {
        var cols=string.Join(",",table.Columns.Select(c=>Q(c.Name)));
        await using var scan=source.CreateCommand();scan.Transaction=read;scan.CommandText="SELECT "+cols+" FROM "+Q(table.Name);
        await using var insert=new NpgsqlCommand("INSERT INTO public."+Q(table.Name)+" ("+cols+") VALUES ("+
            string.Join(",",table.Columns.Select((_,i)=>"@p"+i))+")",target,tx);
        for(var i=0;i<table.Columns.Length;i++)insert.Parameters.Add("p"+i,table.Columns[i].Type);
        var expected=new List<string>();
        await using(var rows=await scan.ExecuteReaderAsync(ct))
            while(await rows.ReadAsync(ct))
            {
                if(expected.Count>=100000)throw new InvalidOperationException("Fixture row limit exceeded.");
                var values=Row(rows,table,true);
                for(var i=0;i<values.Length;i++)insert.Parameters[i].Value=values[i]??DBNull.Value;
                if(await insert.ExecuteNonQueryAsync(ct)!=1)throw new InvalidOperationException("Insert failed.");
                expected.Add(Hash(key,values));
            }
        var actual=new List<string>();
        await using(var verify=new NpgsqlCommand("SELECT "+cols+" FROM public."+Q(table.Name),target,tx))
        await using(var rows=await verify.ExecuteReaderAsync(ct))
            while(await rows.ReadAsync(ct))
            {
                if(actual.Count>=100000)throw new InvalidOperationException("Verification row limit exceeded.");
                actual.Add(Hash(key,Row(rows,table,false)));
            }
        expected.Sort(StringComparer.Ordinal);actual.Sort(StringComparer.Ordinal);
        if(!expected.SequenceEqual(actual,StringComparer.Ordinal))throw new InvalidOperationException("Transfer verification failed.");
        return new(table.Name,expected.Count);
    }
    private static async Task<int> VerifySequences(SqliteConnection source,SqliteTransaction read,
        NpgsqlConnection target,NpgsqlTransaction tx,Table[] tables,CancellationToken ct)
    {
        var highWater=new Dictionary<string,long>(StringComparer.Ordinal);
        await using(var scan=source.CreateCommand())
        {
            scan.Transaction=read;scan.CommandText="SELECT count(*) FROM sqlite_master WHERE name='sqlite_sequence'";
            if(Convert.ToInt64(await scan.ExecuteScalarAsync(ct))==1)
            {
                scan.CommandText="SELECT name,seq FROM sqlite_sequence";
                await using var rows=await scan.ExecuteReaderAsync(ct);
                while(await rows.ReadAsync(ct))
                    if(!highWater.TryAdd(rows.GetString(0),rows.GetInt64(1)))throw new InvalidOperationException("Duplicate sequence.");
            }
        }
        var count=0;
        foreach(var table in tables)
        foreach(var column in table.Columns.Where(c=>c.Type is NpgsqlDbType.Integer or NpgsqlDbType.Bigint or NpgsqlDbType.Smallint))
        {
            await using var probe=new NpgsqlCommand("SELECT pg_get_serial_sequence(@table,@column)",target,tx);
            probe.Parameters.AddWithValue("table","public."+Q(table.Name));probe.Parameters.AddWithValue("column",column.Name);
            if(await probe.ExecuteScalarAsync(ct) is not string sequence)continue;
            if(table.Key.Length!=1||table.Key[0]!=column.Name)throw new InvalidOperationException("Unsupported generated key.");
            var max=await Scalar(target,tx,"SELECT COALESCE(MAX("+Q(column.Name)+"),0) FROM public."+Q(table.Name),ct);
            if(highWater.Remove(table.Name,out var old))max=Math.Max(max,old);
            max=Math.Max(max,0);
            if(max>0)
            {
                await using var set=new NpgsqlCommand("SELECT setval(CAST(@seq AS regclass),@value,true)",target,tx);
                set.Parameters.AddWithValue("seq",sequence);set.Parameters.AddWithValue("value",max);
                await set.ExecuteScalarAsync(ct);
            }
            await using var next=new NpgsqlCommand("SELECT nextval(CAST(@seq AS regclass))",target,tx);
            next.Parameters.AddWithValue("seq",sequence);
            if(Convert.ToInt64(await next.ExecuteScalarAsync(ct))<=max)throw new InvalidOperationException("Sequence not advanced.");
            count++;
        }
        if(highWater.Count!=0)throw new InvalidOperationException("Unmapped source sequence.");
        return count;
    }
    public static Task<Report> VerifyAsync(string sourcePath,string disposableConnection,CancellationToken ct=default) =>
        TransferAsync(sourcePath,disposableConnection,commitFixture:false,ct);

    // Accessible to AuthSmoke only. The dedicated service database is discarded by CI.
    internal static Task<Report> CommitFixtureAsync(string sourcePath,string disposableConnection,CancellationToken ct) =>
        TransferAsync(sourcePath,disposableConnection,commitFixture:true,ct);

    private static async Task<Report> TransferAsync(string sourcePath,string disposableConnection,bool commitFixture,CancellationToken ct)
    {
        var provided=new NpgsqlConnectionStringBuilder(disposableConnection);
        if(provided.Host!="127.0.0.1"||provided.Port!=55432||provided.Database!="mysticego_recovery_ci"||provided.Username!="mystic_test")
            throw new InvalidOperationException("Dedicated disposable local CI required.");
        if(!(await AuthMigrationPreflight.InspectAsync(sourcePath,ct)).SchemaCompatible)
            throw new InvalidOperationException("Source schema preflight blocked transfer.");
        var cs=new NpgsqlConnectionStringBuilder{Host="127.0.0.1",Port=55432,Database="mysticego_recovery_ci",
            Username="mystic_test",Password=provided.Password,Pooling=false,Timeout=5,CommandTimeout=60,IncludeErrorDetail=false}.ConnectionString;
        using var model=new AuthDbContext(new DbContextOptionsBuilder<AuthDbContext>().UseNpgsql(cs).Options);
        var plan=Plan(model);
        await using var source=new SqliteConnection(new SqliteConnectionStringBuilder{
            DataSource=sourcePath,Mode=SqliteOpenMode.ReadOnly,Pooling=false,DefaultTimeout=5}.ConnectionString);
        await source.OpenAsync(ct);await using var read=source.BeginTransaction(deferred:true);
        await using var target=new NpgsqlConnection(cs);await target.OpenAsync(ct);
        await using var tx=await target.BeginTransactionAsync(ct);
        await using(var guard=new NpgsqlCommand("SELECT pg_advisory_xact_lock(671021905); SET LOCAL search_path TO public;",target,tx))
            await guard.ExecuteNonQueryAsync(ct);
        if(await Scalar(target,tx,"SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'",ct)!=0)
            throw new InvalidOperationException("Destination public schema must be empty.");
        await using(var create=new NpgsqlCommand(model.Database.GenerateCreateScript(),target,tx))
            await create.ExecuteNonQueryAsync(ct);
        var key=RandomNumberGenerator.GetBytes(32);
        try
        {
            var reports=new List<TableResult>();
            foreach(var table in plan)
            {
                reports.Add(await Copy(source,read,target,tx,table,key,ct));
                if(reports.Sum(x=>x.Rows)>1000000)throw new InvalidOperationException("Total fixture limit exceeded.");
            }
            var sequences=await VerifySequences(source,read,target,tx,plan,ct);
            await read.RollbackAsync(ct);
            if(commitFixture)
                await tx.CommitAsync(ct);
            else
                await tx.RollbackAsync(ct);
            return new(commitFixture?"disposable-commit-rehearsal":"disposable-rollback-rehearsal",
                reports.ToArray(),sequences,true,false);
        }
        finally{CryptographicOperations.ZeroMemory(key);}
        // Disposal rolls back if validation fails before commit.
    }
}
