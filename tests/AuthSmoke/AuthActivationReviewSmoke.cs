using System.Security.Cryptography;
using Npgsql;
using Models.Autorization.Data;

internal static class AuthActivationReviewSmoke
{
    public static async Task ReviewActualAsync(NpgsqlDataSource admin,string cs,string secret,AuthBackupEnvelope.Restored candidate)
    {
        void Require(bool ok,string detail){if(!ok)throw new Exception("Actual activation review: "+detail);}
        async Task Exec(string sql){await using var cmd=admin.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        var proof=candidate.SingleUseEvidence??throw new Exception("Missing successful single-use restore provenance.");
        var digest=candidate.CandidateSha256??throw new Exception("Missing measured candidate.");
        Require(digest==await AuthBackupEnvelope.MeasureQuarantineAsync(candidate),"initial measurement changed");
        var review=new AuthActivationReviewAuthority.Review(proof.Realm,proof.Generation,proof.EnvelopeSha256,
            proof.Challenge,digest,Guid.NewGuid(),Guid.NewGuid());
        var root=Directory.CreateTempSubdirectory("actual-activation-review-");
        try
        {
            string FileFor(string role)
            {
                var path=Path.Combine(root.FullName,role+".connection");
                File.WriteAllText(path,new NpgsqlConnectionStringBuilder(cs){Username=role,Password=secret,Pooling=false}.ConnectionString);
                return path;
            }
            await using var owner=new AuthActivationReviewAuthority(FileFor("fixture_offline_owner"));
            await using var coordinator=new AuthActivationReviewAuthority(FileFor("fixture_activation_coordinator"));
            Require(!await owner.ApproveCandidateAsync(review with{RestoreChallenge=AuthRecoveryAuthority.NewChallenge()},candidate),"foreign restore challenge approved");
            Require(!await coordinator.ClaimCandidateAsync(review,candidate),"claim without review");
            Require(await owner.ApproveCandidateAsync(review,candidate),"actual candidate review failed");
            var ring=Directory.GetFiles(candidate.KeyRingPath,"key-*.xml").Single();
            var original=File.ReadAllBytes(ring);
            try
            {
                // XML whitespace is still valid but changes the exact measured bytes.
                File.AppendAllText(ring,"\n");
                Require(!await coordinator.ClaimCandidateAsync(review,candidate),"modified key ring claimed");
            }
            finally{File.WriteAllBytes(ring,original);CryptographicOperations.ZeroMemory(original);}
            var extra=Path.Combine(candidate.Directory,"auth.db-wal");
            File.WriteAllText(extra,"fixture-sidecar");
            try
            {
                var denied=false;
                try{await coordinator.ClaimCandidateAsync(review,candidate);}
                catch(InvalidOperationException){denied=true;}
                Require(denied,"unexpected sidecar admitted");
            }
            finally{File.Delete(extra);}
            var dbBytes=File.ReadAllBytes(candidate.DatabasePath);
            try
            {
                await using(var db=new Microsoft.Data.Sqlite.SqliteConnection(new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder{
                    DataSource=candidate.DatabasePath,Pooling=false}.ConnectionString))
                {
                    await db.OpenAsync();
                    await using var cmd=db.CreateCommand();
                    cmd.CommandText="UPDATE users SET \"IsActive\"=1";
                    await cmd.ExecuteNonQueryAsync();
                }
                Require(!await coordinator.ClaimCandidateAsync(review,candidate),"modified account database claimed");
            }
            finally{File.WriteAllBytes(candidate.DatabasePath,dbBytes);CryptographicOperations.ZeroMemory(dbBytes);}
            Require(await coordinator.ClaimCandidateAsync(review,candidate),"unchanged candidate claim failed");
            Require(!await coordinator.ClaimCandidateAsync(review,candidate),"actual candidate replay");
            var handoff=Guid.NewGuid();
            var ringBytes=File.ReadAllBytes(ring);
            try
            {
                File.AppendAllText(ring,"\n");
                Require(!await coordinator.ReserveHandoffAsync(review,candidate,handoff),"tampered candidate reserved");
            }
            finally{File.WriteAllBytes(ring,ringBytes);CryptographicOperations.ZeroMemory(ringBytes);}
            async Task<bool> RuntimeCall(string function,Guid operation)
            {
                await using var db=NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(cs){
                    Username="fixture_mutator",Password=secret,Pooling=false}.ConnectionString);
                await using var cmd=db.CreateCommand(function switch{
                    "open"=>"SELECT recovery_authority.open_runtime_window(@realm,@operation)",
                    "begin"=>"SELECT recovery_authority.begin_mutation(@realm,@operation)",
                    "complete"=>"SELECT recovery_authority.complete_mutation(@realm,@operation)",
                    _=>throw new ArgumentException()});
                cmd.Parameters.AddWithValue("realm",review.Realm);
                cmd.Parameters.AddWithValue("operation",operation);
                return await cmd.ExecuteScalarAsync() is true;
            }
            async Task Denied(Func<Task<bool>> action)
            {
                try{await action();}
                catch(PostgresException e) when(e.SqlState=="42501"){return;}
                throw new Exception("Expected handoff role denial.");
            }
            await using(var runtime=new AuthActivationReviewAuthority(FileFor("fixture_mutator")))
            {
                await Denied(()=>runtime.ReserveHandoffAsync(review,candidate,handoff));
                await Denied(()=>runtime.AbandonHandoffAsync(review.Realm,handoff));
            }
            await Denied(()=>coordinator.AbandonHandoffAsync(review.Realm,handoff));
            // A UUID alone must not be enough: no handoff before independent
            // provisioning of the destination's dedicated LOGIN.
            Require(!await coordinator.ReserveHandoffAsync(review,candidate,handoff),"unprovisioned target reserved");
            await Denied(()=>coordinator.RegisterTargetAsync(review.Realm,review.TargetId,"fixture_activation_target"));
            Require(!await owner.RegisterTargetAsync(review.Realm,review.TargetId,"fixture_mutator"),"mutation role bound as target");
            // An acknowledgement grant does not make a mixed direct-grant role safe.
            const string claim="EXECUTE ON FUNCTION recovery_authority.claim_activation_review(text,bigint,text,text,text,uuid,uuid)";
            await Exec("GRANT "+claim+" TO fixture_activation_target");
            try
            {
                Require(!await owner.RegisterTargetAsync(review.Realm,review.TargetId,"fixture_activation_target"),"mixed direct-grant target registered");
            }
            finally{await Exec("REVOKE "+claim+" FROM fixture_activation_target");}
            Require(await owner.RegisterTargetAsync(review.Realm,review.TargetId,"fixture_activation_target"),"target registration failed");
            await Exec("GRANT "+claim+" TO fixture_activation_target");
            try
            {
                Require(!await coordinator.ReserveHandoffAsync(review,candidate,handoff),"target with changed grants reserved");
            }
            finally{await Exec("REVOKE "+claim+" FROM fixture_activation_target");}
            Require(!await owner.RegisterTargetAsync(review.Realm,review.TargetId,"fixture_activation_foreign"),"target binding replaced");
            await using var target=new AuthActivationReviewAuthority(FileFor("fixture_activation_target"));
            await using var foreignTarget=new AuthActivationReviewAuthority(FileFor("fixture_activation_foreign"));
            Require(!await target.AcknowledgeTargetAsync(review,candidate,handoff),"acknowledged without active reservation");
            var otherHandoff=Guid.NewGuid();
            var reserved=await Task.WhenAll(coordinator.ReserveHandoffAsync(review,candidate,handoff),
                coordinator.ReserveHandoffAsync(review,candidate,otherHandoff));
            Require(reserved.Count(x=>x)==1,"exclusive handoff reservation");
            var active=reserved[0]?handoff:otherHandoff;
            await Denied(()=>coordinator.AcknowledgeTargetAsync(review,candidate,active));
            Require(!await foreignTarget.AcknowledgeTargetAsync(review,candidate,active),"foreign LOGIN acknowledged target");
            Require(!await target.AcknowledgeTargetAsync(review with{TargetId=Guid.NewGuid()},candidate,active),"wrong target UUID acknowledged");
            Require(!await target.AcknowledgeTargetAsync(review,candidate,Guid.NewGuid()),"wrong handoff acknowledged");
            Require(!await owner.RegisterTargetAsync(review.Realm,Guid.NewGuid(),"fixture_activation_foreign"),"target registered during active handoff");
            var targetBytes=File.ReadAllBytes(ring);
            try
            {
                File.AppendAllText(ring,"\n");
                Require(!await target.AcknowledgeTargetAsync(review,candidate,active),"tampered target candidate acknowledged");
            }
            finally{File.WriteAllBytes(ring,targetBytes);CryptographicOperations.ZeroMemory(targetBytes);}
            await Exec("GRANT SELECT(realm) ON recovery_authority.realm_state TO fixture_activation_target");
            try
            {
                Require(!await target.AcknowledgeTargetAsync(review,candidate,active),"target with changed column grant acknowledged");
            }
            finally{await Exec("REVOKE SELECT(realm) ON recovery_authority.realm_state FROM fixture_activation_target");}
            Console.WriteLine("Activation target role isolation smoke passed: mixed direct grants rejected at registration, reserve and acknowledgement.");
            var acknowledgements=await Task.WhenAll(target.AcknowledgeTargetAsync(review,candidate,active),
                target.AcknowledgeTargetAsync(review,candidate,active));
            Require(acknowledgements.Count(x=>x)==1,"target acknowledgement not single-use");
            await using(var restartedTarget=new AuthActivationReviewAuthority(FileFor("fixture_activation_target")))
                Require(!await restartedTarget.AcknowledgeTargetAsync(review,candidate,active),"target acknowledgement replayed");
            Require(!await RuntimeCall("open",Guid.NewGuid()),"normal runtime admitted during handoff");
            Require(!await RuntimeCall("begin",Guid.NewGuid()),"ordinary mutation admitted during handoff");
            Require(!await RuntimeCall("complete",active),"ordinary mutation completion released handoff");
            await using(var reader=NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(cs){
                Username="fixture_attester",Password=secret,Pooling=false}.ConnectionString))
            await using(var publisher=NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(cs){
                Username="fixture_publisher",Password=secret,Pooling=false}.ConnectionString))
            {
                var state=await new AuthRecoveryAuthority(reader).ReadAsync(review.Realm);
                Require(state is {EnvelopeSha256:null}&&state.Generation==review.Generation+1,
                    "handoff did not burn reviewed generation");
                Require(!await new AuthRecoveryAuthority(publisher).AdvanceAsync(review.Realm,state!.Generation,review.EnvelopeSha256),
                    "checkpoint published during handoff");
            }
            await using(var restarted=new AuthActivationReviewAuthority(FileFor("fixture_activation_coordinator")))
                Require(!await restarted.ReserveHandoffAsync(review,candidate,Guid.NewGuid()),"handoff replay after restart");
            Require(!await owner.AbandonHandoffAsync("foreign",active),"foreign realm abandonment");
            Require(!await owner.AbandonHandoffAsync(review.Realm,Guid.NewGuid()),"unknown handoff abandonment");
            Require(await owner.AbandonHandoffAsync(review.Realm,active),"exact owner abandonment");
            Require(!await owner.AbandonHandoffAsync(review.Realm,active),"repeat abandonment");
            Require(!await target.AcknowledgeTargetAsync(review,candidate,active),"abandoned handoff acknowledged");
            Console.WriteLine("Activation target acknowledgement smoke passed: restricted LOGIN bound at reservation, foreign LOGIN/UUID/tamper rejection, concurrent one-use acknowledgement, restart replay and abandoned denial. Quarantine retained.");
            Require(!await coordinator.ReserveHandoffAsync(review,candidate,Guid.NewGuid()),"burned generation reused");
            // Do not open a new runtime in this realm: the enclosing fenced restore
            // regression will check the next guarded startup after abandonment.
            Console.WriteLine("Activation handoff reservation smoke passed: measured candidate, exclusive durable reservation, guarded startup/mutation denial, restricted exact abandonment, burned generation. No runtime activation.");
            var blocked=false;
            try{await AuthRestoreQuarantine.RejectRuntimeAsync(new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder{
                DataSource=candidate.DatabasePath}.ConnectionString);}
            catch(InvalidOperationException e) when(e.Message==AuthRestoreQuarantine.StartupDenied){blocked=true;}
            Require(blocked,"review bypassed quarantine");
            Console.WriteLine("Actual activation candidate smoke passed: encrypted restore provenance, measured SQLite/key ring, tamper/sidecar denial, unchanged single-use claim, quarantine retained.");
        }
        finally{root.Delete(true);}
    }

    public static async Task Run(NpgsqlDataSource admin,string cs,string secret,
        AuthRecoveryAuthority publisher,AuthRecoveryAuthority attester,AuthRecoveryAuthority consumer)
    {
        void Require(bool ok,string detail){if(!ok)throw new Exception("Activation review: "+detail);}
        async Task Exec(string sql){await using var cmd=admin.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        using(var stream=typeof(AuthActivationReviewSmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.Activation.Sql")
            ??throw new Exception("Activation review SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(await reader.ReadToEndAsync());
        await Exec("CREATE ROLE fixture_activation_coordinator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"+secret+"'; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO fixture_activation_coordinator; GRANT USAGE ON SCHEMA recovery_authority TO fixture_activation_coordinator; GRANT EXECUTE ON FUNCTION recovery_authority.claim_activation_review(text,bigint,text,text,text,uuid,uuid) TO fixture_activation_coordinator");
        using(var stream=typeof(AuthActivationReviewSmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.Handoff.Sql")
            ??throw new Exception("Activation handoff SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(await reader.ReadToEndAsync());
        await Exec("GRANT EXECUTE ON FUNCTION recovery_authority.reserve_activation_handoff(text,bigint,text,text,text,uuid,uuid,uuid) TO fixture_activation_coordinator");
        using(var stream=typeof(AuthActivationReviewSmoke).Assembly.GetManifestResourceStream("MysticEgo.RecoveryAuthority.Target.Sql")
            ??throw new Exception("Activation target SQL missing."))
        using(var reader=new StreamReader(stream))await Exec(await reader.ReadToEndAsync());
        foreach(var role in new[]{"fixture_activation_target","fixture_activation_foreign"})
        {
            await Exec("CREATE ROLE "+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'; GRANT CONNECT ON DATABASE mysticego_recovery_authority_ci TO "+role+"; GRANT USAGE ON SCHEMA recovery_authority TO "+role+"; GRANT EXECUTE ON FUNCTION recovery_authority.acknowledge_activation_target(text,bigint,uuid,uuid,uuid,text) TO "+role);
        }
        var root=Directory.CreateTempSubdirectory("activation-review-fixture-");
        try
        {
            string FileFor(string role)
            {
                var path=Path.Combine(root.FullName,role+".connection");
                File.WriteAllText(path,new NpgsqlConnectionStringBuilder(cs){Username=role,Password=secret,Pooling=false}.ConnectionString);
                return path;
            }
            await using var owner=new AuthActivationReviewAuthority(FileFor("fixture_offline_owner"));
            await using var coordinator=new AuthActivationReviewAuthority(FileFor("fixture_activation_coordinator"));
            using var signer=RSA.Create(2048);using var verifier=RSA.Create();
            verifier.ImportSubjectPublicKeyInfo(signer.ExportSubjectPublicKeyInfo(),out _);
            // Synthetic candidate digest and destination only. An operational review
            // must measure the actual quarantined DB/ring and validate stopped writers.
            async Task<AuthActivationReviewAuthority.Review> Prepare(string realm)
            {
                await Exec("INSERT INTO recovery_authority.realm_state VALUES ('"+realm+"',0,NULL)");
                var envelope=RandomNumberGenerator.GetBytes(64);
                var digest=Convert.ToHexString(SHA256.HashData(envelope));
                Require(await publisher.AdvanceAsync(realm,0,digest),"publish fixture");
                var nonce=AuthRecoveryAuthority.NewChallenge();
                var proof=await attester.AttestAsync(realm,nonce,signer)??throw new Exception("Missing fixture proof");
                var review=new AuthActivationReviewAuthority.Review(realm,1,digest,nonce,
                    Convert.ToHexString(RandomNumberGenerator.GetBytes(32)),Guid.NewGuid(),Guid.NewGuid());
                Require(!await owner.ApproveAsync(review),"unconsumed restore challenge approved");
                Require(await consumer.VerifyAndConsumeAsync(proof,realm,nonce,1,verifier,envelope),"consume restore proof");
                return review;
            }
            async Task Denied(Func<Task<bool>> action)
            {
                try{await action();}
                catch(PostgresException e) when(e.SqlState=="42501"){return;}
                throw new Exception("Expected role denial");
            }
            var good=await Prepare("activation-review-fixture");
            Require(!await coordinator.ClaimAsync(good),"claim before owner approval");
            foreach(var role in new[]{"fixture_mutator","fixture_publisher","fixture_attester","fixture_recovery_consumer"})
            {
                await using var unrelated=new AuthActivationReviewAuthority(FileFor(role));
                await Denied(()=>unrelated.ApproveAsync(good));
                await Denied(()=>unrelated.ClaimAsync(good));
            }
            await Denied(()=>coordinator.ApproveAsync(good));
            Require(!await owner.ApproveAsync(good with{RestoreChallenge=AuthRecoveryAuthority.NewChallenge()}),"unknown restore challenge");
            Require(await owner.ApproveAsync(good),"owner approval");
            Require(!await owner.ApproveAsync(good with{ReviewId=Guid.NewGuid()}),"second approval same generation");
            foreach(var other in new[]{good with{Realm="foreign"},good with{Generation=2},good with{EnvelopeSha256=new string('A',64)},
                good with{RestoreChallenge=AuthRecoveryAuthority.NewChallenge()},good with{CandidateSha256=new string('B',64)},
                good with{TargetId=Guid.NewGuid()},good with{ReviewId=Guid.NewGuid()}})
                Require(!await coordinator.ClaimAsync(other),"mismatched review claimed");
            var concurrent=await Task.WhenAll(coordinator.ClaimAsync(good),coordinator.ClaimAsync(good));
            Require(concurrent.Count(x=>x)==1,"claim not single use");
            await using(var restarted=new AuthActivationReviewAuthority(FileFor("fixture_activation_coordinator")))
                Require(!await restarted.ClaimAsync(good),"review replay after restart");
            var stale=await Prepare("activation-review-stale");
            Require(await owner.ApproveAsync(stale),"stale fixture approve");
            Require(await publisher.AdvanceAsync(stale.Realm,1,null),"invalidate generation");
            Require(!await coordinator.ClaimAsync(stale),"stale generation claimed");
            var expired=await Prepare("activation-review-expired");
            Require(await owner.ApproveAsync(expired),"expiry fixture approve");
            await Exec("UPDATE recovery_authority.activation_review SET expires_at=clock_timestamp()-interval '1 second' WHERE realm='activation-review-expired'");
            Require(!await coordinator.ClaimAsync(expired),"expired review claimed");
            Console.WriteLine("Activation review smoke passed: independent VerifyFull roles, consumed challenge, exact generation/candidate/target, one-use concurrent claim, restart replay, expiry and invalidation. No runtime activation.");
        }
        finally{root.Delete(true);}
    }
}
