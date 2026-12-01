using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using System.Security.Cryptography;
using System.Text.Json;

internal static class AuthMigrationPreflightSmoke
{
    public static async Task Run()
    {
        void Require(bool ok,string message){if(!ok)throw new Exception("Auth migration preflight: "+message);}
        var dir=Directory.CreateTempSubdirectory("mystic-auth-preflight-").FullName;
        try
        {
            var path=Path.Combine(dir,"auth.db");
            var options=new DbContextOptionsBuilder<AuthDbContext>().UseSqlite(
                new SqliteConnectionStringBuilder{DataSource=path,Pooling=false}.ConnectionString).Options;
            await using(var db=new AuthDbContext(options))
            {
                await db.Database.EnsureCreatedAsync();
                db.Users.Add(new User{Login="fixture-private-login",PasswordHash="fixture-private-hash"});
                await db.SaveChangesAsync();
            }
            byte[] Hash()=>SHA256.HashData(File.ReadAllBytes(path));
            var before=Hash();
            var report=await AuthMigrationPreflight.InspectAsync(path);
            Require(report.SchemaCompatible&&!report.TransferReady,"fresh model schema should match but not certify transfer");
            Require(report.ExpectedTables==report.ActualTables,"complete table inventory");
            foreach(var name in new[]{"users","refresh_tokens","consumed_refresh_tokens","account_passkeys","account_totp_factors",
                "dark_identity_root_keys","workload_key_states","person_account_bindings","kyc_webhook_work","person_age_evidence"})
                Require(report.Contracts.Any(x=>x.Table==name),"missing security contract "+name);
            var serialized=JsonSerializer.Serialize(report);
            Require(!serialized.Contains("fixture-private")&&!serialized.Contains(path),"private rows or paths in report");
            Require(Hash().SequenceEqual(before),"source changed during inspection");

            async Task Sql(string sql)
            {
                await using var conn=new SqliteConnection(new SqliteConnectionStringBuilder{DataSource=path,Pooling=false}.ConnectionString);
                await conn.OpenAsync();await using var cmd=conn.CreateCommand();cmd.CommandText=sql;await cmd.ExecuteNonQueryAsync();
            }
            // Use the actual historical additive schema creator, not an invented legacy DDL.
            await Sql("DROP TABLE identity_metric_hours; DROP TABLE identity_worker_heartbeats;");
            await using(var upgraded=new AuthDbContext(options))
                await AccountSecuritySchema.UpgradeAsync(upgraded,default);
            before=Hash();report=await AuthMigrationPreflight.InspectAsync(path);
            Require(report.SchemaCompatible,"known additive varchar/bigint declarations must match");
            Require(Hash().SequenceEqual(before),"legacy preflight wrote source");
            await Sql("CREATE TABLE private_unknown_fixture (v TEXT); ALTER TABLE users ADD COLUMN private_unknown_column TEXT; DROP TABLE identity_metric_hours;");
            before=Hash();report=await AuthMigrationPreflight.InspectAsync(path);
            Require(!report.SchemaCompatible&&!report.TransferReady,"unknown and missing schema must block");
            Require(report.Findings.Any(x=>x.Code=="unmapped-source-table")&&
                report.Findings.Any(x=>x.Code=="unmapped-column"&&x.KnownTable=="users")&&
                report.Findings.Any(x=>x.Code=="missing-table"&&x.KnownTable=="identity_metric_hours"),"schema blockers absent");
            Require(!JsonSerializer.Serialize(report).Contains("private_unknown"),"unknown object names leaked");
            Require(Hash().SequenceEqual(before),"damaged schema altered by preflight");
            var absent=Path.Combine(dir,"absent.db");var rejected=false;
            try{await AuthMigrationPreflight.InspectAsync(absent);}catch(InvalidOperationException){rejected=true;}
            Require(rejected&&!File.Exists(absent),"absent database created");
        }
        finally{Directory.Delete(dir,true);}
        Console.WriteLine("Auth migration preflight smoke passed (provider schema, security tables, source immutability, unknown schema denial)");
    }
}
