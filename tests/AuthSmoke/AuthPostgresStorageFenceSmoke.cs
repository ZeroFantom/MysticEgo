using Npgsql;

internal static class AuthPostgresStorageFenceSmoke
{
    // Only the disposable PostgreSQL role fixture. Never use against deployed Auth.
    public static async Task Run(NpgsqlDataSource admin,string adminConnection,string secret)
    {
        void Require(bool ok,string detail){if(!ok)throw new Exception("PostgreSQL storage fence: "+detail);}
        var settings=new NpgsqlConnectionStringBuilder(adminConnection);
        Require(settings.Host=="127.0.0.1"&&settings.Port==55433&&
            settings.Database=="mysticego_recovery_authority_ci"&&settings.Username=="mystic_test"&&
            settings.SslMode==SslMode.VerifyFull,"dedicated fixture required");
        Require(secret.Length==48&&secret.All(c=>Uri.IsHexDigit(c)),"disposable credential required");
        const string database="mysticego_auth_role_ci";
        const string oldRole="fixture_fence_old";
        const string nextRole="fixture_fence_next";
        async Task Exec(NpgsqlDataSource db,string sql)
        {await using var cmd=db.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        await Exec(admin,"CREATE ROLE "+oldRole+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; CREATE ROLE "+nextRole+" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT CONNECT ON DATABASE "+database+" TO "+oldRole);
        await using var dbAdmin=NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(settings.ConnectionString){Database=database,Pooling=false}.ConnectionString);
        NpgsqlDataSource Login(string role)=>NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(settings.ConnectionString){
            Database=database,Username=role,Password=secret,Pooling=false}.ConnectionString);
        await using var oldStore=Login(oldRole);
        await using var nextStore=Login(nextRole);
        await using var unrelated=Login("fixture_auth_runtime");
        await Exec(dbAdmin,"CREATE TABLE auth.fixture_fence(id integer PRIMARY KEY, payload integer NOT NULL); INSERT INTO auth.fixture_fence VALUES(1,10); GRANT USAGE ON SCHEMA auth TO "+oldRole+"; GRANT SELECT,INSERT,UPDATE,DELETE ON auth.fixture_fence TO "+oldRole);
        async Task DeniedLogin(NpgsqlDataSource source)
        {
            try{await using var connection=await source.OpenConnectionAsync();}
            catch(PostgresException e) when(e.SqlState is "28000" or "42501"){return;}
            throw new Exception("Storage fence: expected fresh LOGIN refusal");
        }
        await DeniedLogin(nextStore);
        await using var stale=await oldStore.OpenConnectionAsync();
        await using var unrelatedConnection=await unrelated.OpenConnectionAsync();
        await using(var committed=stale.CreateCommand())
        {committed.CommandText="UPDATE auth.fixture_fence SET payload=20 WHERE id=1";Require(await committed.ExecuteNonQueryAsync()==1,"initial write");}
        await using var pending=await stale.BeginTransactionAsync();
        await using(var uncommitted=stale.CreateCommand())
        {
            uncommitted.Transaction=pending;
            uncommitted.CommandText="UPDATE auth.fixture_fence SET payload=99 WHERE id=1";
            Require(await uncommitted.ExecuteNonQueryAsync()==1,"pending write");
        }
        // NOLOGIN is committed first: revoking CONNECT alone does not close
        // sessions that were already authenticated. Kill only this role in this DB.
        await Exec(dbAdmin,"ALTER ROLE "+oldRole+" NOLOGIN; REVOKE CONNECT ON DATABASE "+database+" FROM "+oldRole);
        await DeniedLogin(oldStore);
        await using(var stop=dbAdmin.CreateCommand("SELECT coalesce(bool_and(pg_terminate_backend(pid,5000)),true) FROM pg_stat_activity WHERE datname=current_database() AND usename=@role AND pid<>pg_backend_pid()"))
        {
            stop.Parameters.AddWithValue("role",oldRole);
            Require(await stop.ExecuteScalarAsync() is true,"backend termination not confirmed");
        }
        await Exec(dbAdmin,"REVOKE ALL ON auth.fixture_fence FROM "+oldRole+"; REVOKE ALL ON SCHEMA auth FROM "+oldRole);
        // Inspect the actual catalog: no old sessions or prepared transactions.
        await using(var verify=dbAdmin.CreateCommand("""
            SELECT NOT r.rolcanlogin
              AND NOT has_database_privilege(r.oid,current_database(),'CONNECT')
              AND NOT has_schema_privilege(r.oid,'auth','USAGE')
              AND NOT has_table_privilege(r.oid,'auth.fixture_fence','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              AND NOT has_any_column_privilege(r.oid,'auth.fixture_fence','SELECT,INSERT,UPDATE,REFERENCES')
              AND NOT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND usename=@role)
              AND NOT EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE database=current_database() AND owner=@role)
            FROM pg_roles r WHERE r.rolname=@role
            """))
        {
            verify.Parameters.AddWithValue("role",oldRole);
            Require(await verify.ExecuteScalarAsync() is true,"storage isolation not confirmed");
        }
        await using(var check=dbAdmin.CreateCommand("SELECT payload FROM auth.fixture_fence WHERE id=1"))
            Require(Convert.ToInt32(await check.ExecuteScalarAsync())==20,"uncommitted old writer was not rolled back");
        await using(var live=unrelatedConnection.CreateCommand())
        {live.CommandText="SELECT count(*) FROM auth.fixture_account";Require(Convert.ToInt64(await live.ExecuteScalarAsync())==1,"unrelated session interrupted");}
        await DeniedLogin(oldStore);
        await DeniedLogin(nextStore);
        // Only now admit the replacement. No restored Auth database is involved.
        await Exec(dbAdmin,"GRANT CONNECT ON DATABASE "+database+" TO "+nextRole+"; GRANT USAGE ON SCHEMA auth TO "+nextRole+"; GRANT SELECT,INSERT,UPDATE,DELETE ON auth.fixture_fence TO "+nextRole+"; ALTER ROLE "+nextRole+" LOGIN");
        await Exec(nextStore,"UPDATE auth.fixture_fence SET payload=30 WHERE id=1");
        await DeniedLogin(oldStore);
        await using(var check=dbAdmin.CreateCommand("SELECT payload FROM auth.fixture_fence WHERE id=1"))
            Require(Convert.ToInt32(await check.ExecuteScalarAsync())==30,"replacement write not confirmed");
        Console.WriteLine("PostgreSQL storage fence smoke passed: exact old LOGIN disabled, reconnect refused, active backend terminated, pending transaction rolled back, ACL/session/prepared-transaction evidence, unrelated session preserved, replacement admitted only afterwards. Disposable fixture; no activation.");
    }
}
