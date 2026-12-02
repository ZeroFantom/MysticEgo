using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Data;
using Npgsql;

internal static class AuthMeasuredStartupIntentSmoke
{
    internal static async Task Run(NpgsqlDataSource admin,string cs,string secret,
        string dbPath,string ring,string root,byte[] key,bool startActual=false,bool failAfterStart=false,bool holdForProcessDeath=false)
    {
        void Require(bool ok,string detail){if(!ok)throw new Exception("Measured startup intent: "+detail);}
        if((failAfterStart||holdForProcessDeath)&&!startActual||failAfterStart&&holdForProcessDeath)throw new ArgumentException("Failure injection requires actual startup.");
        var realm=holdForProcessDeath?AuthRestoredProcessDeathSmoke.Realm:failAfterStart?"measured-startup-fault-fixture":startActual?"measured-startup-real-fixture":"measured-startup-fixture";
        var oldRole=holdForProcessDeath?"fixture_measured_kill_old":failAfterStart?"fixture_measured_fault_old":startActual?"fixture_measured_real_old":"fixture_measured_old";
        var newRole=holdForProcessDeath?"fixture_measured_kill_new":failAfterStart?"fixture_measured_fault_new":startActual?"fixture_measured_real_new":"fixture_measured_new";
        var targetRole=holdForProcessDeath?"fixture_measured_kill_target":failAfterStart?"fixture_measured_fault_target":startActual?"fixture_measured_real_target":"fixture_measured_target";
        async Task Exec(string sql)
        {await using var cmd=admin.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        await Exec("INSERT INTO recovery_authority.realm_state VALUES ('"+realm+"',0,NULL)");
        foreach(var role in new[]{oldRole,newRole})
            await Exec("CREATE ROLE "+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT mystic_recovery_mutator TO "+role+"; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO "+role);
        await Exec("CREATE ROLE "+targetRole+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO "+targetRole+"; GRANT USAGE ON SCHEMA recovery_authority TO "+targetRole+"; GRANT EXECUTE ON FUNCTION recovery_authority.acknowledge_activation_target(text,bigint,uuid,uuid,uuid,text) TO "+targetRole);
        string Connection(string role)=>new NpgsqlConnectionStringBuilder(cs){Username=role,Password=secret,Pooling=false}.ConnectionString;
        await using var ownerStore=NpgsqlDataSource.Create(Connection("fixture_offline_owner"));
        await using var publisherStore=NpgsqlDataSource.Create(Connection("fixture_publisher"));
        await using var attesterStore=NpgsqlDataSource.Create(Connection("fixture_attester"));
        await using var consumerStore=NpgsqlDataSource.Create(Connection("fixture_recovery_consumer"));
        await using var oldStore=NpgsqlDataSource.Create(Connection(oldRole));
        await using var newStore=NpgsqlDataSource.Create(Connection(newRole));
        string FileFor(string role)
        {
            var path=Path.Combine(root,role+".connection");
            File.WriteAllText(path,Connection(role));
            File.SetUnixFileMode(path,UnixFileMode.UserRead|UnixFileMode.UserWrite);
            return path;
        }
        await using var owner=new AuthActivationReviewAuthority(FileFor("fixture_offline_owner"));
        await using var coordinator=new AuthActivationReviewAuthority(FileFor("fixture_activation_coordinator"));
        await using var target=new AuthActivationReviewAuthority(FileFor(targetRole));
        await using var successor=new AuthActivationReviewAuthority(FileFor(newRole));
        await using(var enable=ownerStore.CreateCommand("SELECT recovery_authority.enable_exclusive_runtime('"+realm+"')"))
            Require(await enable.ExecuteScalarAsync() is true,"exclusive enrollment");
        await using(var bind=ownerStore.CreateCommand("SELECT recovery_authority.bind_runtime_login('"+realm+"',NULL,'"+oldRole+"')"))
            Require(await bind.ExecuteScalarAsync() is true,"initial runtime binding");
        var hold=Guid.NewGuid();
        await using(var enter=ownerStore.CreateCommand("SELECT recovery_authority.enter_offline_hold(@realm,@hold)"))
        {
            enter.Parameters.AddWithValue("realm",realm);enter.Parameters.AddWithValue("hold",hold);
            Require(await enter.ExecuteScalarAsync() is true,"offline hold");
        }
        var published=await AuthFencedCheckpointPublisher.PublishAsync(dbPath,ring,root,realm,key,2,new AuthRecoveryAuthority(publisherStore));
        Require(published.Generation==3,"published generation");
        using var signer=RSA.Create(2048);using var verifier=RSA.Create();
        verifier.ImportSubjectPublicKeyInfo(signer.ExportSubjectPublicKeyInfo(),out _);
        var challenge=AuthRecoveryAuthority.NewChallenge();
        var proof=await new AuthRecoveryAuthority(attesterStore).AttestAsync(realm,challenge,signer)
            ??throw new Exception("Missing measured checkpoint proof.");
        var candidate=await AuthBackupEnvelope.RestoreSingleUseQuarantineAsync(published.EnvelopePath,root,realm,key,
            new AuthRecoveryAuthority(consumerStore),proof,challenge,published.Generation,verifier);
        var digest=candidate.CandidateSha256??throw new Exception("Missing measured candidate digest.");
        var review=new AuthActivationReviewAuthority.Review(realm,published.Generation,published.Sha256,challenge,digest,Guid.NewGuid(),Guid.NewGuid());
        var handoff=Guid.NewGuid();var intent=Guid.NewGuid();
        // This digest represents a fixture report, not real host fencing evidence.
        var evidence=Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("disposable-measured-fixture")));
        Require(await owner.RegisterTargetAsync(realm,review.TargetId,targetRole),"target registration");
        Require(await owner.ApproveCandidateAsync(review,candidate),"owner review");
        Require(await coordinator.ClaimCandidateAsync(review,candidate),"coordinator claim");
        Require(await coordinator.ReserveHandoffAsync(review,candidate,handoff),"handoff reserve");
        Require(await target.AcknowledgeTargetAsync(review,candidate,handoff),"target acknowledge");
        var keyFile=Directory.GetFiles(candidate.KeyRingPath,"key-*.xml").Single();
        async Task RejectTampered(Func<Task<bool>> action,string detail)
        {
            var bytes=File.ReadAllBytes(keyFile);
            try
            {
                File.AppendAllText(keyFile,"\n");
                Require(!await action(),detail);
            }
            finally{File.WriteAllBytes(keyFile,bytes);CryptographicOperations.ZeroMemory(bytes);}
        }
        Task<bool> Prepare()=>owner.PrepareCutoverAsync(review,candidate,hold,handoff,oldRole,newRole,evidence);
        Task<bool> Issue()=>owner.IssueStartupIntentAsync(review,candidate,hold,handoff,intent,evidence);
        Task<bool> Claim()=>successor.ClaimStartupIntentAsync(review,candidate,hold,handoff,intent,evidence);
        await RejectTampered(Prepare,"tampered candidate prepared");
        Require(await Prepare(),"actual measured cutover preparation");
        await RejectTampered(Issue,"tampered candidate intent issued");
        Require(await Issue(),"actual measured intent issuance");
        await RejectTampered(Claim,"tampered candidate intent claimed");
        Require(await Claim(),"actual measured intent claim");
        Require(!await Claim(),"measured intent replay");
        Require(!await new AuthRecoveryMutationGuard(oldStore,realm).OpenRuntimeWindowAsync(Guid.NewGuid()),"old runtime admitted");
        Require(!await new AuthRecoveryMutationGuard(newStore,realm).OpenRuntimeWindowAsync(Guid.NewGuid()),"successor runtime admitted");
        var blocked=false;
        try
        {
            await Api.Auth.Program.Main(new[]{"--Authorization:ConnectionString="+new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder{
                DataSource=candidate.DatabasePath,Pooling=false}.ConnectionString});
        }
        catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){blocked=true;}
        Require(blocked,"actual Auth startup bypassed quarantine");
        Require(digest==await AuthBackupEnvelope.MeasureQuarantineAsync(candidate),"candidate modified by denied startup");
        // Explicit grant only to the disposable successor, never to the shared mutator group.
        await Exec("GRANT EXECUTE ON FUNCTION recovery_authority.admit_restored_runtime(text,uuid,uuid,uuid,uuid,text,text) TO "+newRole);
        var window=Guid.NewGuid();
        Task<bool> Admit(Guid id,Guid requestedWindow)=>successor.AdmitMeasuredRuntimeAsync(review,candidate,hold,handoff,id,requestedWindow,evidence);
        Require(!await Admit(Guid.NewGuid(),window),"foreign startup intent admitted");
        await RejectTampered(()=>Admit(intent,window),"tampered candidate admitted");
        var unauthorized=false;
        try{await using var deny=oldStore.CreateCommand("SELECT recovery_authority.admit_restored_runtime(NULL,NULL,NULL,NULL,NULL,NULL,NULL)");await deny.ExecuteScalarAsync();}
        catch(PostgresException e) when(e.SqlState=="42501"){unauthorized=true;}
        Require(unauthorized,"retired login has admission grant");
        var fencePath=Path.Combine(root,"measured-admission.lock");
        File.WriteAllText(fencePath,"");
        File.SetUnixFileMode(fencePath,UnixFileMode.UserRead|UnixFileMode.UserWrite);
        if(startActual)
        {
            var runtimeConnection=new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder{
                DataSource=candidate.DatabasePath,Mode=Microsoft.Data.Sqlite.SqliteOpenMode.ReadWrite,
                Pooling=false,Cache=Microsoft.Data.Sqlite.SqliteCacheMode.Private}.ConnectionString;
            var args=new[]{
                "--Urls:Http=http://127.0.0.1:0",
                "--Authorization:ConnectionString="+runtimeConnection,
                "--Authorization:Jwt:SecretKey="+Convert.ToHexString(RandomNumberGenerator.GetBytes(32)),
                "--Authorization:Jwt:EnableKeyRing=false",
                "--Authorization:Bootstrap:Password=",
                "--Authorization:Session:DetectRefreshReplay=true",
                "--Authorization:Recovery:GuardUserAndRoleMutations=true",
                "--Authorization:Recovery:RequireLocalWriterFence=true",
                "--Authorization:Recovery:LocalWriterFencePath="+fencePath,
                "--Authorization:Recovery:Realm="+realm,
                "--Authorization:Recovery:MutationConnectionFile="+Path.Combine(root,newRole+".connection"),
                "--Authorization:DataProtection:Enabled=true",
                "--Authorization:DataProtection:KeyRingPath="+candidate.KeyRingPath,
                "--Authorization:DataProtection:CertificatePath="+Path.Combine(root,"wrap.pfx"),
                "--Authorization:DataProtection:CertificatePasswordPath="+Path.Combine(root,"wrap.password"),
                "--Authorization:IdentityWorker:Enabled=false",
                "--Authorization:WorkloadTrust:Enabled=false",
                "--Authorization:IdentityOperationsPilot:Enabled=false"
            };
            var startup=new Api.Auth.Program.RestoredStartup(review,candidate,hold,handoff,intent,window,evidence);
            using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(60));
            var reached=false;
            var injected=new InvalidOperationException("Injected post-admission rehearsal failure.");
            var observedFault=false;
            try
            {
            await Api.Auth.Program.RunRestoredRehearsalAsync(args,startup,async app=>
            {
                var address=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
                using var http=new HttpClient(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false}){BaseAddress=new Uri(address),Timeout=TimeSpan.FromSeconds(10)};
                using var response=await http.GetAsync("/health",timeout.Token);
                Require(response.IsSuccessStatusCode,"actual Auth health failed");
                await using var scope=app.Services.CreateAsyncScope();
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                var factor=await db.Set<AccountTotpFactor>().SingleAsync(timeout.Token);
                Require(!factor.Enabled&&factor.LastCounter==99&&!await db.Users.AnyAsync(x=>x.IsActive,timeout.Token),"restored disabled state changed");
                var protector=scope.ServiceProvider.GetRequiredService<IDataProtectionProvider>().CreateProtector("backup-fixture");
                Require(protector.Unprotect(factor.ProtectedSeed)=="synthetic-value","restored encrypted data lost");
                Require(!await new AuthRecoveryMutationGuard(newStore,realm).OpenRuntimeWindowAsync(Guid.NewGuid()),"second runtime window admitted");
                reached=true;
                if(failAfterStart)throw injected;
                if(holdForProcessDeath)
                {
                    Console.WriteLine(AuthRestoredProcessDeathSmoke.Ready);
                    Console.Out.Flush();
                    // Parent must kill this exact child after successful health and data checks.
                    await Task.Delay(Timeout.InfiniteTimeSpan);
                }
            },timeout.Token);
            }
            catch(InvalidOperationException e) when(ReferenceEquals(e,injected)){observedFault=true;}
            Require(observedFault==failAfterStart,"unexpected injected failure outcome");
            Require(reached&&!holdForProcessDeath,"actual Auth not reached or death fixture returned normally");
            var deniedAfter=false;
            try{await Api.Auth.Program.Main(args);}
            catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){deniedAfter=true;}
            Require(deniedAfter,"ordinary restart bypassed quarantine");
            await using(var close=ownerStore.CreateCommand("SELECT recovery_authority.close_runtime_window(@realm,@window)"))
            {
                close.Parameters.AddWithValue("realm",realm);close.Parameters.AddWithValue("window",window);
                Require(await close.ExecuteScalarAsync() is false,"uncertain admission closed generically");
            }
            await using(var audit=admin.CreateCommand("SELECT count(*) FROM recovery_authority.restored_runtime_admission a JOIN recovery_authority.runtime_window w ON w.realm=a.realm AND w.window_id=a.window_id JOIN recovery_authority.realm_state s ON s.realm=a.realm WHERE a.realm=@realm AND a.window_id=@window AND a.intent_id=@intent AND w.closed_at IS NULL AND s.generation=a.admitted_generation AND s.envelope_sha256 IS NULL"))
            {
                audit.Parameters.AddWithValue("realm",realm);audit.Parameters.AddWithValue("window",window);audit.Parameters.AddWithValue("intent",intent);
                Require(Convert.ToInt64(await audit.ExecuteScalarAsync())==1,"durable admission lost after startup outcome");
            }
            Require(!await new AuthRecoveryMutationGuard(newStore,realm).OpenRuntimeWindowAsync(Guid.NewGuid()),"runtime reopened after startup outcome");
            if(failAfterStart)
            {
                const string retryRole="fixture_measured_fault_retry";
                await Exec("CREATE ROLE "+retryRole+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT mystic_recovery_mutator TO "+retryRole+"; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO "+retryRole);
                var retryHold=Guid.NewGuid();
                var recoveryEvidence=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
                var generation=published.Generation+3;
                async Task<bool> Reconcile(NpgsqlDataSource source,Guid requestedWindow,long gen,string expected,string next,Guid nextHold)
                {
                    await using var cmd=source.CreateCommand("SELECT recovery_authority.reconcile_restored_admission(@realm,@handoff,@window,@gen,@expected,@next,@hold,@evidence)");
                    cmd.Parameters.AddWithValue("realm",realm);
                    cmd.Parameters.AddWithValue("handoff",handoff);
                    cmd.Parameters.AddWithValue("window",requestedWindow);
                    cmd.Parameters.AddWithValue("gen",gen);
                    cmd.Parameters.AddWithValue("expected",expected);
                    cmd.Parameters.AddWithValue("next",next);
                    cmd.Parameters.AddWithValue("hold",nextHold);
                    cmd.Parameters.AddWithValue("evidence",recoveryEvidence);
                    return await cmd.ExecuteScalarAsync() is true;
                }
                var denied=false;
                try{await Reconcile(newStore,window,generation,newRole,retryRole,retryHold);}
                catch(PostgresException e) when(e.SqlState=="42501"){denied=true;}
                Require(denied,"runtime reconciled own admission");
                Require(!await Reconcile(ownerStore,Guid.NewGuid(),generation,newRole,retryRole,retryHold),"foreign window reconciled");
                Require(!await Reconcile(ownerStore,window,generation-1,newRole,retryRole,retryHold),"stale generation reconciled");
                Require(!await Reconcile(ownerStore,window,generation,oldRole,retryRole,retryHold),"wrong runtime identity reconciled");
                Require(!await Reconcile(ownerStore,window,generation,newRole,oldRole,retryHold),"retired identity reused");
                Require(!await Reconcile(ownerStore,window,generation,newRole,retryRole,hold),"old hold reused");
                using var offlineFence=AuthLocalWriterFence.Acquire(fencePath);
                var attempts=await Task.WhenAll(
                    Reconcile(ownerStore,window,generation,newRole,retryRole,retryHold),
                    Reconcile(ownerStore,window,generation,newRole,retryRole,retryHold));
                Require(attempts.Count(x=>x)==1,"post-admission reconciliation not single use");
                Require(!await Reconcile(ownerStore,window,generation+1,newRole,retryRole,retryHold),"reconciliation replay");
                await using var retryStore=NpgsqlDataSource.Create(Connection(retryRole));
                foreach(var source in new[]{oldStore,newStore,retryStore})
                {
                    var guard=new AuthRecoveryMutationGuard(source,realm);
                    Require(!await guard.OpenRuntimeWindowAsync(Guid.NewGuid()),"runtime admitted after reconciliation");
                    Require(!await guard.BeginAsync(Guid.NewGuid()),"mutation admitted after reconciliation");
                }
                await using(var cancel=ownerStore.CreateCommand("SELECT recovery_authority.cancel_offline_hold(@realm,@hold)"))
                {
                    cancel.Parameters.AddWithValue("realm",realm);
                    cancel.Parameters.AddWithValue("hold",retryHold);
                    Require(await cancel.ExecuteScalarAsync() is false,"replacement hold cancelled");
                }
                await using(var audit=admin.CreateCommand("SELECT count(*) FROM recovery_authority.post_admission_reconciliation r JOIN recovery_authority.offline_hold f ON f.realm=r.realm AND f.hold_id=r.replacement_hold_id JOIN recovery_authority.realm_state s ON s.realm=r.realm JOIN recovery_authority.restored_runtime_admission a ON a.realm=r.realm AND a.handoff_id=r.handoff_id JOIN recovery_authority.runtime_window w ON w.realm=a.realm AND w.window_id=a.window_id JOIN recovery_authority.runtime_login_binding n ON n.realm=r.realm AND n.login_oid=r.replacement_login_oid JOIN recovery_authority.runtime_login_binding o ON o.realm=r.realm AND o.login_oid=r.failed_login_oid WHERE r.realm=@realm AND r.handoff_id=@handoff AND r.evidence_sha256=@evidence AND f.released_at IS NULL AND s.generation=r.reconciled_generation AND s.envelope_sha256 IS NULL AND w.closed_at IS NOT NULL AND n.retired_at IS NULL AND o.retired_at IS NOT NULL"))
                {
                    audit.Parameters.AddWithValue("realm",realm);
                    audit.Parameters.AddWithValue("handoff",handoff);
                    audit.Parameters.AddWithValue("evidence",recoveryEvidence);
                    Require(Convert.ToInt64(await audit.ExecuteScalarAsync())==1,"reconciliation receipt missing");
                }
                Console.WriteLine("Post-admission reconciliation smoke passed: owner-only, exact generation/window/login, concurrent one-use, fresh protected hold and retired runtime denied.");
            }
            Console.WriteLine("Actual restored Auth startup rehearsal passed: same guarded authority login, local writer fence, real Program initialization and health, decrypted factor and disabled state, ordinary restart denied, durable admission retained.");
            return;
        }
        using var fence=AuthLocalWriterFence.Acquire(fencePath);
        var otherWindow=Guid.NewGuid();
        var admissions=await Task.WhenAll(Admit(intent,window),Admit(intent,otherWindow));
        Require(admissions.Count(x=>x)==1,"atomic admission not single use");
        var admitted=admissions[0]?window:otherWindow;
        Require(!await Admit(intent,Guid.NewGuid()),"admission replay");
        Require(!await new AuthRecoveryMutationGuard(oldStore,realm).OpenRuntimeWindowAsync(Guid.NewGuid()),"old runtime reopened");
        Require(!await new AuthRecoveryMutationGuard(newStore,realm).OpenRuntimeWindowAsync(Guid.NewGuid()),"second runtime window admitted");
        await using(var audit=admin.CreateCommand("SELECT count(*) FROM recovery_authority.restored_runtime_admission a JOIN recovery_authority.activation_handoff h ON h.realm=a.realm AND h.handoff_id=a.handoff_id JOIN recovery_authority.runtime_window w ON w.realm=a.realm AND w.window_id=a.window_id JOIN recovery_authority.realm_state s ON s.realm=a.realm WHERE a.realm=@realm AND a.window_id=@window AND a.intent_id=@intent AND h.admitted_at IS NOT NULL AND h.abandoned_at IS NULL AND w.closed_at IS NULL AND s.generation=a.admitted_generation AND s.envelope_sha256 IS NULL AND NOT EXISTS(SELECT 1 FROM recovery_authority.offline_hold f WHERE f.realm=a.realm AND f.released_at IS NULL)"))
        {
            audit.Parameters.AddWithValue("realm",realm);audit.Parameters.AddWithValue("window",admitted);audit.Parameters.AddWithValue("intent",intent);
            Require(Convert.ToInt64(await audit.ExecuteScalarAsync())==1,"admission receipt or window missing");
        }
        await using(var close=ownerStore.CreateCommand("SELECT recovery_authority.close_runtime_window(@realm,@window)"))
        {
            close.Parameters.AddWithValue("realm",realm);close.Parameters.AddWithValue("window",admitted);
            Require(await close.ExecuteScalarAsync() is false,"uncertain admission closed generically");
        }
        Require(digest==await AuthBackupEnvelope.MeasureQuarantineAsync(candidate),"admission modified candidate");
        Console.WriteLine("Measured atomic restored admission smoke passed: exact successor grant, tamper denial, concurrent one-use admission, durable receipt, duplicate startup and generic close denied; quarantine retained.");
        Console.WriteLine("Measured startup intent smoke passed: real encrypted SQLite/key-ring restore, candidate remeasurement at prepare/issue/claim, tamper denial, one-use intent, actual Auth startup denial, quarantine unchanged. No activation.");
    }
}
