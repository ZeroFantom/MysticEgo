using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Models.Autorization.Data;
using Npgsql;

// Disposable Linux test only. The child performs the genuine single-use restore;
// the parent never reconstructs an admission receipt or grants production access.
internal static class AuthRestoredProcessDeathSmoke
{
    internal const string Realm="measured-startup-kill-fixture";
    internal const string Ready="AUTH_RESTORED_KILL_READY";
    private sealed record Input(string Connection,string Secret,string DbPath,string Ring,string Root,byte[] Key);
    private sealed record Admission(Guid Handoff,Guid Window,long Generation);
    private static void Require(bool ok,string detail)
    {if(!ok)throw new Exception("Restored process death: "+detail);}

    internal static async Task Child()
    {
        if(!OperatingSystem.IsLinux())throw new PlatformNotSupportedException();
        var input=JsonSerializer.Deserialize<Input>(await Console.In.ReadLineAsync()??throw new Exception("Missing fixture input"))
            ??throw new Exception("Invalid fixture input");
        var cs=new NpgsqlConnectionStringBuilder(input.Connection);
        Require(cs.Host=="127.0.0.1"&&cs.Port==55433&&cs.Database=="mysticego_recovery_authority_ci"&&cs.Username=="mystic_test"&&cs.SslMode==SslMode.VerifyFull,"dedicated fixture required");
        Require(Path.IsPathFullyQualified(input.Root)&&Path.GetDirectoryName(input.DbPath)==input.Root&&
            Path.GetDirectoryName(input.Ring)==input.Root&&Path.GetFileName(input.Root).StartsWith("auth-backup-fixture-",StringComparison.Ordinal),"private fixture root required");
        await using var admin=NpgsqlDataSource.Create(input.Connection);
        try
        {
            await AuthMeasuredStartupIntentSmoke.Run(admin,input.Connection,input.Secret,input.DbPath,input.Ring,input.Root,input.Key,startActual:true,holdForProcessDeath:true);
            throw new Exception("Death fixture exited without SIGKILL");
        }
        finally{CryptographicOperations.ZeroMemory(input.Key);}
    }

    internal static async Task Run(NpgsqlDataSource admin,string cs,string secret,string dbPath,string ring,string root,byte[] key)
    {
        Require(OperatingSystem.IsLinux(),"Linux SIGKILL fixture required");
        var info=new ProcessStartInfo(Environment.GetEnvironmentVariable("DOTNET_HOST_PATH")??"dotnet")
        {UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true};
        info.ArgumentList.Add(typeof(AuthRestoredProcessDeathSmoke).Assembly.Location);
        info.ArgumentList.Add("--restored-process-death-child");
        using var child=Process.Start(info)??throw new Exception("Cannot start restored Auth child");
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(150));
        var ct=timeout.Token;
        var stderr=child.StandardError.ReadToEndAsync();
        var fencePath=Path.Combine(root,"measured-admission.lock");
        async Task<Admission> ReadAdmission()
        {
            await using var cmd=admin.CreateCommand("""
                SELECT a.handoff_id,a.window_id,s.generation
                FROM recovery_authority.restored_runtime_admission a
                JOIN recovery_authority.runtime_window w ON w.realm=a.realm AND w.window_id=a.window_id
                JOIN recovery_authority.realm_state s ON s.realm=a.realm
                JOIN recovery_authority.pending_mutation p ON p.realm=a.realm AND p.operation_id=a.window_id
                WHERE a.realm=@realm AND w.closed_at IS NULL AND NOT p.completed
                    AND s.generation=a.admitted_generation AND s.envelope_sha256 IS NULL
                """);
            cmd.Parameters.AddWithValue("realm",Realm);
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            Require(await reader.ReadAsync(ct),"durable admission missing");
            var result=new Admission(reader.GetGuid(0),reader.GetGuid(1),reader.GetInt64(2));
            Require(!await reader.ReadAsync(ct),"multiple admissions");
            return result;
        }
        Admission before;
        try
        {
            // No passwords or backup keys in process arguments or stdout.
            await child.StandardInput.WriteLineAsync(JsonSerializer.Serialize(new Input(cs,secret,dbPath,ring,root,key)));
            child.StandardInput.Close();
            while(true)
            {
                var line=await child.StandardOutput.ReadLineAsync(ct);
                if(line is null)throw new Exception("Child exited before the verified ready marker");
                if(line==Ready)break;
            }
            Require(!child.HasExited,"child did not remain alive");
            before=await ReadAdmission();
            var blocked=false;
            try{using var unexpected=AuthLocalWriterFence.Acquire(fencePath);}
            catch(InvalidOperationException e) when(e.Message==AuthLocalWriterFence.Denied){blocked=true;}
            Require(blocked,"live child did not exclude another writer");
            // Process.Kill on Linux sends SIGKILL, not graceful shutdown.
            child.Kill();
            await child.WaitForExitAsync(ct);
            Require(child.ExitCode==137,"unexpected SIGKILL exit code: "+child.ExitCode);
        }
        finally
        {
            if(!child.HasExited){child.Kill();await child.WaitForExitAsync();}
            await stderr;
        }
        Require(before==await ReadAdmission(),"admission changed after process death");
        using var fence=AuthLocalWriterFence.Acquire(fencePath);
        var candidate=Directory.GetDirectories(root,"auth-quarantine-*").Single();
        var connection=new SqliteConnectionStringBuilder{DataSource=Path.Combine(candidate,"auth.db"),Mode=SqliteOpenMode.ReadWrite,Pooling=false,Cache=SqliteCacheMode.Private}.ConnectionString;
        // The lock has been reacquired, but an ordinary Auth startup must still refuse quarantine.
        var denied=false;
        try{await AuthRestoreQuarantine.RejectRuntimeAsync(connection,ct);}
        catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){denied=true;}
        Require(denied,"quarantine lost on process death");
        string Login(string role)=>new NpgsqlConnectionStringBuilder(cs){Username=role,Password=secret,Pooling=false}.ConnectionString;
        await using var failed=NpgsqlDataSource.Create(Login("fixture_measured_kill_new"));
        var guard=new AuthRecoveryMutationGuard(failed,Realm);
        Require(!await guard.OpenRuntimeWindowAsync(Guid.NewGuid(),ct),"second window admitted after death");
        await using var owner=NpgsqlDataSource.Create(Login("fixture_offline_owner"));
        await using(var close=owner.CreateCommand("SELECT recovery_authority.close_runtime_window(@realm,@window)"))
        {
            close.Parameters.AddWithValue("realm",Realm);close.Parameters.AddWithValue("window",before.Window);
            Require(await close.ExecuteScalarAsync(ct) is false,"generic close accepted after death");
        }
        // The parent has observed exit and now holds the exact local writer fence.
        // This is a disposable same-host evidence report, not production custody.
        var nextHold=Guid.NewGuid();
        var report=Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(
            $"fixture-sigkill:{child.Id}:{before.Window:D}:{before.Generation}:137")));
        await using(var role=admin.CreateCommand("CREATE ROLE fixture_measured_kill_retry LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT mystic_recovery_mutator TO fixture_measured_kill_retry; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_measured_kill_retry"))
            await role.ExecuteNonQueryAsync(ct);
        await using(var reconcile=owner.CreateCommand("SELECT recovery_authority.reconcile_restored_admission(@realm,@handoff,@window,@generation,@failed,@next,@hold,@evidence)"))
        {
            reconcile.Parameters.AddWithValue("realm",Realm);reconcile.Parameters.AddWithValue("handoff",before.Handoff);
            reconcile.Parameters.AddWithValue("window",before.Window);reconcile.Parameters.AddWithValue("generation",before.Generation);
            reconcile.Parameters.AddWithValue("failed","fixture_measured_kill_new");reconcile.Parameters.AddWithValue("next","fixture_measured_kill_retry");
            reconcile.Parameters.AddWithValue("hold",nextHold);reconcile.Parameters.AddWithValue("evidence",report);
            Require(await reconcile.ExecuteScalarAsync(ct) is true,"owner reconciliation after SIGKILL failed");
            Require(await reconcile.ExecuteScalarAsync(ct) is false,"post-death reconciliation replayed");
        }
        await using var retry=NpgsqlDataSource.Create(Login("fixture_measured_kill_retry"));
        foreach(var source in new[]{failed,retry})
        {
            var nextGuard=new AuthRecoveryMutationGuard(source,Realm);
            Require(!await nextGuard.OpenRuntimeWindowAsync(Guid.NewGuid(),ct),"runtime opened while replacement hold active");
            Require(!await nextGuard.BeginAsync(Guid.NewGuid(),ct),"runtime mutation while replacement hold active");
        }
        await using(var cancel=owner.CreateCommand("SELECT recovery_authority.cancel_offline_hold(@realm,@hold)"))
        {
            cancel.Parameters.AddWithValue("realm",Realm);cancel.Parameters.AddWithValue("hold",nextHold);
            Require(await cancel.ExecuteScalarAsync(ct) is false,"post-death hold cancelled");
        }
        denied=false;
        try{await Api.Auth.Program.Main(["--Authorization:ConnectionString="+connection]);}
        catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){denied=true;}
        Require(denied,"ordinary Auth restarted after SIGKILL reconciliation");
        var custodyScript=Environment.GetEnvironmentVariable("MYSTICEGO_AUTH_CUSTODY_SCRIPT");
        if(!string.IsNullOrEmpty(custodyScript))
        {
            Require(Environment.GetEnvironmentVariable("GITHUB_ACTIONS")=="true"&&Path.IsPathFullyQualified(custodyScript)&&File.Exists(custodyScript),"custody must be explicit disposable CI");
            var supervisor=new ProcessStartInfo("sudo"){UseShellExecute=false};
            foreach(var arg in new[]{"-n","env","GITHUB_ACTIONS=true","/usr/bin/python3","-I",custodyScript,"--disposable-ci",root,candidate})
                supervisor.ArgumentList.Add(arg);
            using var observer=Process.Start(supervisor)??throw new Exception("Cannot start independent custody observer");
            using var custodyTimeout=new CancellationTokenSource(TimeSpan.FromSeconds(60));
            try
            {
                await observer.WaitForExitAsync(custodyTimeout.Token);
                Require(observer.ExitCode==0,"separate UID custody verification failed");
            }
            finally{if(!observer.HasExited){observer.Kill(entireProcessTree:true);await observer.WaitForExitAsync();}}
            denied=false;
            try{await AuthRestoreQuarantine.RejectRuntimeAsync(connection);}
            catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){denied=true;}
            Require(denied,"quarantine lost after custody check");
        }
        else Console.WriteLine("Independent Linux UID custody not requested (local rehearsal only).");
        Console.WriteLine("Restored Auth SIGKILL smoke passed: real health-checked child killed, kernel fence released, exact durable admission survived, quarantine and ordinary window/close denial preserved.");
    }
}
