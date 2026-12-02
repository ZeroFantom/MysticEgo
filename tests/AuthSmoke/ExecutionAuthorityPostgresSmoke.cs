using Npgsql;
using System.Security.Cryptography;

internal static class ExecutionAuthorityPostgresSmoke
{
    // Called only inside the disposable independent recovery-authority CI fixture.
    public static async Task Run(NpgsqlDataSource admin,string cs)
    {
        void Require(bool ok,string detail){if(!ok)throw new Exception("Execution authority: "+detail);}
        async Task Exec(NpgsqlDataSource db,string sql)
        {await using var cmd=db.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        foreach(var resource in new[]{"MysticEgo.ExecutionAuthority.Sql","MysticEgo.ExecutionAuthority.Dispatch.Sql"})
        {
            using var stream=typeof(ExecutionAuthorityPostgresSmoke).Assembly.GetManifestResourceStream(resource)
                ??throw new Exception("Missing fixture SQL.");
            using var reader=new StreamReader(stream);
            await Exec(admin,await reader.ReadToEndAsync());
        }
        var secret=Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
        foreach(var role in new[]{"fixture_dispatch_a","fixture_dispatch_b","fixture_dispatch_none"})
            await Exec(admin,$"CREATE ROLE {role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '{secret}'; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO {role}; GRANT USAGE ON SCHEMA execution_authority TO {role}; GRANT EXECUTE ON FUNCTION execution_authority.register_dispatch(uuid,uuid),execution_authority.consume_dispatch(uuid,uuid) TO {role};");
        NpgsqlDataSource Login(string role)=>NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(cs)
            {Username=role,Password=secret,Pooling=false}.ConnectionString);
        await using var a=Login("fixture_dispatch_a");
        await using var b=Login("fixture_dispatch_b");
        await using var none=Login("fixture_dispatch_none");
        var first=Guid.NewGuid();var second=Guid.NewGuid();
        await Exec(admin,$"INSERT INTO execution_authority.installations(installation_id,cutover_complete) VALUES('{first:D}',true),('{second:D}',true); INSERT INTO execution_authority.dispatchers VALUES('{first:D}','fixture_dispatch_a'),('{second:D}','fixture_dispatch_b');");
        async Task<bool> Call(NpgsqlDataSource db,string operation,Guid installation,Guid execution)
        {
            if(operation is not ("register_dispatch" or "consume_dispatch" or "consume"))throw new ArgumentException();
            await using var cmd=db.CreateCommand("SELECT execution_authority."+operation+"(@installation,@execution)");
            cmd.Parameters.AddWithValue("installation",installation);
            cmd.Parameters.AddWithValue("execution",execution);
            return (await cmd.ExecuteScalarAsync()) is true;
        }
        async Task Denied(Func<Task> action)
        {
            try{await action();}
            catch(PostgresException e) when(e.SqlState=="42501"){return;}
            throw new Exception("Expected PostgreSQL permission denial.");
        }
        var migrating=Guid.NewGuid();var historical=Guid.NewGuid();
        await Exec(admin,$"INSERT INTO execution_authority.installations(installation_id,enabled) VALUES('{migrating:D}',false); INSERT INTO execution_authority.dispatchers VALUES('{migrating:D}','fixture_dispatch_a');");
        await Denied(()=>Call(a,"register_dispatch",migrating,historical));
        await Denied(()=>Exec(a,$"SELECT execution_authority.import_legacy_reservations('{migrating:D}',ARRAY['{historical:D}'::uuid])"));
        await Exec(admin,$"SELECT execution_authority.import_legacy_reservations('{migrating:D}',ARRAY['{historical:D}'::uuid]); SELECT execution_authority.import_legacy_reservations('{migrating:D}',ARRAY['{historical:D}'::uuid]); UPDATE execution_authority.installations SET enabled=true WHERE installation_id='{migrating:D}'");
        await Denied(()=>Call(a,"register_dispatch",migrating,Guid.NewGuid()));
        await Exec(admin,$"UPDATE execution_authority.installations SET cutover_complete=true WHERE installation_id='{migrating:D}'");
        Require(!await Call(a,"register_dispatch",migrating,historical),"imported execution revived");
        Require(await Call(a,"register_dispatch",migrating,Guid.NewGuid()),"completed cutover not admitted");
        await Denied(()=>Exec(admin,$"SELECT execution_authority.import_legacy_reservations('{migrating:D}',ARRAY['{historical:D}'::uuid])"));
        var id=Guid.NewGuid();
        await Denied(()=>Call(a,"consume_dispatch",first,id));
        await Denied(()=>Call(b,"register_dispatch",first,id));
        await Denied(()=>Call(none,"register_dispatch",first,id));
        await Denied(()=>Call(a,"consume",first,id));
        await Denied(()=>Exec(a,"DELETE FROM execution_authority.consumed"));
        await Denied(()=>Exec(a,"UPDATE execution_authority.dispatches SET expires_at=now()"));
        var registered=await Task.WhenAll(Call(a,"register_dispatch",first,id),Call(a,"register_dispatch",first,id));
        Require(registered.Count(x=>x)==1,"concurrent dispatch registration was not single-use");
        await Denied(()=>Call(b,"consume_dispatch",first,id));
        await Denied(()=>Call(a,"consume_dispatch",second,id));
        var consumed=await Task.WhenAll(Call(a,"consume_dispatch",first,id),Call(a,"consume_dispatch",first,id));
        Require(consumed.Count(x=>x)==1,"concurrent execution was not single-use");
        await using(var restarted=Login("fixture_dispatch_a"))
        {
            Require(!await Call(restarted,"register_dispatch",first,id),"restart revived dispatch");
            Require(!await Call(restarted,"consume_dispatch",first,id),"restart revived consumption");
        }
        var expired=Guid.NewGuid();
        Require(await Call(a,"register_dispatch",first,expired),"expiry setup");
        await Exec(admin,$"UPDATE execution_authority.dispatches SET expires_at=now()-interval '1 second' WHERE installation_id='{first:D}' AND execution_id='{expired:D}'");
        await Denied(()=>Call(a,"consume_dispatch",first,expired));
        Require(!await Call(a,"register_dispatch",first,expired),"expired identifier was reusable");
        var disabled=Guid.NewGuid();
        Require(await Call(a,"register_dispatch",first,disabled),"disable setup");
        await Exec(admin,$"UPDATE execution_authority.installations SET enabled=false WHERE installation_id='{first:D}'");
        await Denied(()=>Call(a,"consume_dispatch",first,disabled));
        await Denied(()=>Call(a,"register_dispatch",first,Guid.NewGuid()));
        Require(await Call(b,"register_dispatch",second,Guid.NewGuid()),"unrelated installation affected");
        using(var stream=typeof(ExecutionAuthorityPostgresSmoke).Assembly.GetManifestResourceStream("MysticEgo.ExecutionAuthority.Bound.Sql")??throw new Exception("Bound SQL missing"))
        using(var reader=new StreamReader(stream))await Exec(admin,await reader.ReadToEndAsync());
        foreach(var role in new[]{"fixture_dispatch_a","fixture_dispatch_b","fixture_dispatch_none"})
            await Exec(admin,$"GRANT EXECUTE ON FUNCTION execution_authority.register_bound_dispatch(uuid,uuid,text),execution_authority.consume_bound_dispatch(uuid,uuid,text),execution_authority.cancel_bound_dispatch(uuid,uuid) TO {role}");
        await Exec(admin,$"UPDATE execution_authority.installations SET enabled=true WHERE installation_id='{first:D}'");
        async Task<bool> Bound(NpgsqlDataSource db,string operation,Guid installation,Guid execution,string? digest=null)
        {
            if(operation is not ("register_bound_dispatch" or "consume_bound_dispatch" or "cancel_bound_dispatch"))throw new ArgumentException();
            await using var cmd=db.CreateCommand("SELECT execution_authority."+operation+(digest is null?"(@i,@e)":"(@i,@e,@d)"));
            cmd.Parameters.AddWithValue("i",installation);cmd.Parameters.AddWithValue("e",execution);
            if(digest is not null)cmd.Parameters.AddWithValue("d",digest);
            return await cmd.ExecuteScalarAsync() is true;
        }
        var good=new string('A',64);var wrong=new string('B',64);var boundId=Guid.NewGuid();
        Require(await Bound(a,"register_bound_dispatch",first,boundId,good),"bound registration denied");
        await Denied(()=>Bound(a,"consume_bound_dispatch",first,boundId,wrong));
        await Denied(()=>Bound(b,"consume_bound_dispatch",first,boundId,good));
        Require(await Bound(a,"consume_bound_dispatch",first,boundId,good),"exact digest denied");
        Require(!await Bound(a,"consume_bound_dispatch",first,boundId,good),"bound replay accepted");
        var cancel=Guid.NewGuid();
        Require(await Bound(a,"register_bound_dispatch",first,cancel,good),"cancel fixture registration");
        Require(await Bound(a,"cancel_bound_dispatch",first,cancel),"bound cancellation denied");
        Require(await Bound(a,"cancel_bound_dispatch",first,cancel),"cancellation not idempotent");
        Require(!await Bound(a,"consume_bound_dispatch",first,cancel,good),"cancelled execution revived");
        await Denied(()=>Bound(a,"consume_bound_dispatch",first,disabled,good));
        try{await Call(a,"consume",first,Guid.NewGuid());throw new Exception("Legacy consume still exists");}
        catch(PostgresException ex) when(ex.SqlState=="42883"){}
        Console.WriteLine("Execution authority PostgreSQL smoke passed: bound payload, mismatch refusal, cancellation, legacy retirement and role isolation.");
        var dispatcherCs=new NpgsqlConnectionStringBuilder(cs){Username="fixture_dispatch_a",Password=secret,Pooling=false}.ConnectionString;
        await BoundExecutionEndToEndSmoke.Run(admin,dispatcherCs,first);
    }
}
