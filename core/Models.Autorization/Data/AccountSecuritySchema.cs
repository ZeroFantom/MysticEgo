using Microsoft.EntityFrameworkCore;
using System.Data;

namespace Models.Autorization.Data;

public static class AccountSecuritySchema
{
    // Additive compatibility upgrade for existing SQLite and PostgreSQL installations.
    public static async Task UpgradeAsync(AuthDbContext db,CancellationToken ct)
    {
        if(db.Database.IsNpgsql())
        {
            await db.Database.ExecuteSqlRawAsync("""
                ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS "SessionId" uuid NULL;
                ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS "LastSeenUtc" timestamp with time zone NULL;
                ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS "MfaFactorId" uuid NULL;
                ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS "PasskeyCredentialHash" varchar(64) NULL;
                """,ct);
        }
        else
        {
            var connection=db.Database.GetDbConnection();
            var opened=connection.State!=ConnectionState.Open;
            if(opened)await connection.OpenAsync(ct);
            try
            {
                var columns=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                await using(var cmd=connection.CreateCommand())
                {
                    cmd.CommandText="PRAGMA table_info(refresh_tokens)";
                    await using var reader=await cmd.ExecuteReaderAsync(ct);
                    while(await reader.ReadAsync(ct))columns.Add(reader.GetString(1));
                }
                if(!columns.Contains("SessionId"))await db.Database.ExecuteSqlRawAsync("ALTER TABLE refresh_tokens ADD COLUMN \"SessionId\" TEXT NULL",ct);
                if(!columns.Contains("PasskeyCredentialHash"))await db.Database.ExecuteSqlRawAsync("ALTER TABLE refresh_tokens ADD COLUMN \"PasskeyCredentialHash\" TEXT NULL",ct);
                if(!columns.Contains("MfaFactorId"))await db.Database.ExecuteSqlRawAsync("ALTER TABLE refresh_tokens ADD COLUMN \"MfaFactorId\" TEXT NULL",ct);
                if(!columns.Contains("LastSeenUtc"))await db.Database.ExecuteSqlRawAsync("ALTER TABLE refresh_tokens ADD COLUMN \"LastSeenUtc\" TEXT NULL",ct);
            }
            finally{if(opened)await connection.CloseAsync();}
        }
        await db.Database.ExecuteSqlRawAsync("CREATE UNIQUE INDEX IF NOT EXISTS \"IX_refresh_tokens_SessionId\" ON refresh_tokens (\"SessionId\")",ct);
        var guid=db.Database.IsNpgsql()?"uuid":"TEXT";
        var timestamp=db.Database.IsNpgsql()?"timestamp with time zone":"TEXT";
        var boolean=db.Database.IsNpgsql()?"boolean":"INTEGER";
        var sql=$"""
            CREATE TABLE IF NOT EXISTS auth_recovery_mutation_receipts (
                "Realm" varchar(128) NOT NULL,
                "OperationId" {guid} NOT NULL,
                "Kind" varchar(32) NOT NULL,
                "SessionsRemoved" INTEGER NOT NULL,
                PRIMARY KEY ("Realm","OperationId")
            );
            CREATE TABLE IF NOT EXISTS kyc_recovery_decisions (
                "CaseId" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "PersonId" {guid} NOT NULL,
                "PreviousAttemptId" {guid} NOT NULL,
                "NewAttemptId" {guid} NOT NULL,
                "ReviewerId" {guid} NOT NULL,
                "DecidedUtc" {timestamp} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_kyc_recovery_decisions_PreviousAttemptId" ON kyc_recovery_decisions ("PreviousAttemptId");
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_kyc_recovery_decisions_NewAttemptId" ON kyc_recovery_decisions ("NewAttemptId");
            CREATE INDEX IF NOT EXISTS "IX_kyc_recovery_decisions_UserId" ON kyc_recovery_decisions ("UserId");
            CREATE TABLE IF NOT EXISTS kyc_identity_decisions (
                "AttemptId" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "PersonId" {guid} NOT NULL,
                "ReviewCaseId" {guid} NOT NULL,
                "ReviewerId" {guid} NOT NULL,
                "EvidenceVersion" bigint NOT NULL,
                "DecidedUtc" {timestamp} NOT NULL,
                "ValidUntilUtc" {timestamp} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_kyc_identity_decisions_ReviewCaseId" ON kyc_identity_decisions ("ReviewCaseId");
            CREATE INDEX IF NOT EXISTS "IX_kyc_identity_decisions_UserId" ON kyc_identity_decisions ("UserId");
            CREATE TABLE IF NOT EXISTS kyc_webhook_receipts (
                "ProviderId" varchar(64) NOT NULL,
                "EventId" varchar(128) NOT NULL,
                "AttemptId" {guid} NOT NULL,
                "BodyDigest" varchar(64) NOT NULL,
                "ReceivedUtc" {timestamp} NOT NULL,
                "ProcessedUtc" {timestamp} NULL,
                PRIMARY KEY ("ProviderId","EventId")
            );
            CREATE INDEX IF NOT EXISTS "IX_kyc_webhook_receipts_AttemptId" ON kyc_webhook_receipts ("AttemptId");
            CREATE TABLE IF NOT EXISTS identity_worker_heartbeats (
                "InstanceId" {guid} NOT NULL PRIMARY KEY,
                "SeenUtc" {timestamp} NOT NULL,
                "IterationFailed" {boolean} NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_identity_worker_heartbeats_SeenUtc" ON identity_worker_heartbeats ("SeenUtc");
            CREATE TABLE IF NOT EXISTS identity_metric_hours (
                "HourUtc" {timestamp} NOT NULL,
                "Outcome" varchar(16) NOT NULL,
                "ErrorCode" varchar(32) NOT NULL,
                "DurationBand" varchar(16) NOT NULL,
                "Count" bigint NOT NULL,
                PRIMARY KEY ("HourUtc","Outcome","ErrorCode","DurationBand")
            );
            CREATE TABLE IF NOT EXISTS kyc_webhook_work (
                "ProviderId" varchar(64) NOT NULL,
                "EventId" varchar(128) NOT NULL,
                "State" varchar(16) NOT NULL,
                "AttemptCount" INTEGER NOT NULL,
                "NextAttemptUtc" {timestamp} NOT NULL,
                "LeaseId" {guid} NULL,
                "LeaseUntilUtc" {timestamp} NULL,
                "LastErrorCode" varchar(32) NOT NULL,
                "UpdatedUtc" {timestamp} NOT NULL,
                PRIMARY KEY ("ProviderId","EventId"),
                FOREIGN KEY ("ProviderId","EventId") REFERENCES kyc_webhook_receipts("ProviderId","EventId") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IX_kyc_webhook_work_ProviderId_State_NextAttemptUtc" ON kyc_webhook_work ("ProviderId","State","NextAttemptUtc");
            CREATE TABLE IF NOT EXISTS kyc_provider_evidence (
                "AttemptId" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "ProviderId" varchar(64) NOT NULL,
                "ProviderReference" varchar(160) NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "SessionExpiresUtc" {timestamp} NOT NULL,
                "Version" bigint NOT NULL,
                "Outcome" INTEGER NULL,
                "ObservedUtc" {timestamp} NULL,
                "ReconciledUtc" {timestamp} NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_kyc_provider_evidence_ProviderId_ProviderReference" ON kyc_provider_evidence ("ProviderId","ProviderReference");
            CREATE INDEX IF NOT EXISTS "IX_kyc_provider_evidence_UserId" ON kyc_provider_evidence ("UserId");
            CREATE TABLE IF NOT EXISTS account_kyc_states (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "AttemptId" {guid} NOT NULL,
                "State" varchar(24) NOT NULL,
                "Revision" bigint NOT NULL,
                "UpdatedUtc" {timestamp} NOT NULL,
                "VerifiedUntilUtc" {timestamp} NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_account_kyc_states_AttemptId" ON account_kyc_states ("AttemptId");
            CREATE TABLE IF NOT EXISTS person_account_bindings (
                "PersonId" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE RESTRICT,
                "CreatedUtc" {timestamp} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_person_account_bindings_UserId" ON person_account_bindings ("UserId");
            CREATE TABLE IF NOT EXISTS person_age_evidence (
                "PersonId" {guid} NOT NULL REFERENCES person_account_bindings("PersonId") ON DELETE CASCADE,
                "Threshold" INTEGER NOT NULL,
                "PolicyRevision" INTEGER NOT NULL,
                "IssuerId" varchar(64) NOT NULL,
                "EvidenceId" {guid} NOT NULL,
                "Version" bigint NOT NULL,
                "Predicate" INTEGER NOT NULL,
                "IssuedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "ReconciledUtc" {timestamp} NOT NULL,
                "Revoked" {boolean} NOT NULL,
                PRIMARY KEY ("PersonId","Threshold","PolicyRevision")
            );
            CREATE TABLE IF NOT EXISTS account_passkeys (
                "CredentialHash" varchar(64) NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "Realm" varchar(128) NOT NULL,
                "RpId" varchar(253) NOT NULL,
                "CredentialId" varchar(2048) NOT NULL,
                "PublicKey" varchar(4096) NOT NULL,
                "SignCount" bigint NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "RevokedUtc" {timestamp} NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_account_passkeys_UserId" ON account_passkeys ("UserId");
            CREATE TABLE IF NOT EXISTS passkey_ceremonies (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "Id" {guid} NOT NULL,
                "SessionId" {guid} NOT NULL,
                "Realm" varchar(128) NOT NULL,
                "Origin" varchar(512) NOT NULL,
                "Purpose" varchar(16) NOT NULL,
                "OptionsJson" TEXT NOT NULL,
                "CredentialFingerprint" varchar(64) NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "WindowEndsUtc" {timestamp} NOT NULL,
                "Consumed" {boolean} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_passkey_ceremonies_Id" ON passkey_ceremonies ("Id");
            CREATE TABLE IF NOT EXISTS dark_identity_mfa_recoveries (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "ChallengeId" {guid} NOT NULL,
                "OldFactorId" {guid} NOT NULL,
                "NewFactorId" {guid} NOT NULL,
                "ProtectedSeed" varchar(2048) NOT NULL,
                "CredentialFingerprint" varchar(64) NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_dark_identity_mfa_recoveries_ChallengeId" ON dark_identity_mfa_recoveries ("ChallengeId");
            CREATE TABLE IF NOT EXISTS dark_identity_root_challenges (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "Id" {guid} NOT NULL,
                "ProvisioningId" {guid} NOT NULL,
                "FactorId" {guid} NOT NULL,
                "Realm" varchar(128) NOT NULL,
                "Kind" varchar(16) NOT NULL,
                "Fingerprint" varchar(64) NOT NULL,
                "OperationDigest" varchar(64) NOT NULL,
                "Nonce" varchar(64) NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "WindowEndsUtc" {timestamp} NOT NULL,
                "Attempts" INTEGER NOT NULL,
                "Consumed" {boolean} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_dark_identity_root_challenges_Id" ON dark_identity_root_challenges ("Id");
            CREATE TABLE IF NOT EXISTS dark_identity_root_keys (
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "Kind" varchar(16) NOT NULL,
                "Realm" varchar(128) NOT NULL,
                "Fingerprint" varchar(64) NOT NULL,
                "PublicKey" varchar(256) NOT NULL,
                "ProvisioningId" {guid} NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "RevokedUtc" {timestamp} NULL,
                PRIMARY KEY ("UserId","Kind")
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_dark_identity_root_keys_Fingerprint" ON dark_identity_root_keys ("Fingerprint");
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_dark_identity_root_keys_ProvisioningId_Kind" ON dark_identity_root_keys ("ProvisioningId","Kind");
            CREATE TABLE IF NOT EXISTS dark_identity_root_history (
                "Fingerprint" varchar(64) NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "Kind" varchar(16) NOT NULL,
                "ProvisioningId" {guid} NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_dark_identity_root_history_ProvisioningId_Kind" ON dark_identity_root_history ("ProvisioningId","Kind");
            INSERT INTO dark_identity_root_history ("Fingerprint","UserId","Kind","ProvisioningId","CreatedUtc")
                SELECT "Fingerprint","UserId","Kind","ProvisioningId","CreatedUtc" FROM dark_identity_root_keys WHERE 1=1
                ON CONFLICT ("Fingerprint") DO NOTHING;
            CREATE TABLE IF NOT EXISTS mfa_password_windows (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "ExpiresUtc" {timestamp} NOT NULL,
                "Attempts" INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS mfa_lifecycle_windows (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "ExpiresUtc" {timestamp} NOT NULL,
                "Attempts" INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS totp_enrollments (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "SessionId" {guid} NOT NULL,
                "FactorId" {guid} NOT NULL,
                "Realm" varchar(256) NOT NULL,
                "ProtectedSeed" varchar(2048) NOT NULL,
                "CredentialFingerprint" varchar(64) NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "Attempts" INTEGER NOT NULL,
                "Consumed" {boolean} NOT NULL
            );
            CREATE TABLE IF NOT EXISTS mfa_login_challenges (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "FactorId" {guid} NOT NULL,
                "ChallengeHash" varchar(64) NOT NULL,
                "CredentialFingerprint" varchar(64) NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "Attempts" INTEGER NOT NULL,
                "Consumed" {boolean} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_mfa_login_challenges_ChallengeHash" ON mfa_login_challenges ("ChallengeHash");
            CREATE TABLE IF NOT EXISTS account_totp_factors (
                "UserId" {guid} NOT NULL PRIMARY KEY REFERENCES users("Id") ON DELETE CASCADE,
                "FactorId" {guid} NOT NULL,
                "ProtectedSeed" varchar(2048) NOT NULL,
                "LastCounter" bigint NOT NULL,
                "Enabled" {boolean} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_account_totp_factors_FactorId" ON account_totp_factors ("FactorId");
            CREATE TABLE IF NOT EXISTS workload_key_states (
                "IdentityId" {guid} NOT NULL PRIMARY KEY REFERENCES managed_identities("Id") ON DELETE CASCADE,
                "Revision" bigint NOT NULL,
                "KeyId" varchar(43) NOT NULL,
                "ClientCertificateSha256" varchar(43) NOT NULL DEFAULT '',
                "Revoked" {boolean} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_workload_key_states_KeyId" ON workload_key_states ("KeyId");
            CREATE TABLE IF NOT EXISTS workload_proof_receipts (
                "IdentityId" {guid} NOT NULL REFERENCES managed_identities("Id") ON DELETE CASCADE,
                "Nonce" {guid} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                PRIMARY KEY ("IdentityId","Nonce")
            );
            CREATE INDEX IF NOT EXISTS "IX_workload_proof_receipts_ExpiresUtc" ON workload_proof_receipts ("ExpiresUtc");
            CREATE TABLE IF NOT EXISTS consumed_refresh_tokens (
                "TokenHash" varchar(64) NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "SessionId" {guid} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_consumed_refresh_tokens_ExpiresUtc" ON consumed_refresh_tokens ("ExpiresUtc");
            CREATE INDEX IF NOT EXISTS "IX_consumed_refresh_tokens_UserId" ON consumed_refresh_tokens ("UserId");
            CREATE TABLE IF NOT EXISTS telegram_mini_sessions (
                "ProofKey" varchar(64) NOT NULL PRIMARY KEY,
                "TokenHash" varchar(64) NOT NULL,
                "BotId" varchar(20) NOT NULL,
                "Subject" varchar(20) NOT NULL,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "LinkedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "RetainUntilUtc" {timestamp} NOT NULL,
                "Revoked" {boolean} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_telegram_mini_sessions_TokenHash" ON telegram_mini_sessions ("TokenHash");
            CREATE INDEX IF NOT EXISTS "IX_telegram_mini_sessions_RetainUntilUtc" ON telegram_mini_sessions ("RetainUntilUtc");
            CREATE INDEX IF NOT EXISTS "IX_telegram_mini_sessions_UserId" ON telegram_mini_sessions ("UserId");
            CREATE TABLE IF NOT EXISTS chat_rp_preferences (
                "Provider" varchar(16) NOT NULL,
                "BotId" varchar(20) NOT NULL,
                "Peer" varchar(24) NOT NULL,
                "Subject" varchar(20) NOT NULL,
                "Enabled" {boolean} NOT NULL,
                "ChangedUtc" {timestamp} NOT NULL,
                PRIMARY KEY ("Provider","BotId","Peer","Subject")
            );
            CREATE TABLE IF NOT EXISTS chat_rp_consents (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "Provider" varchar(16) NOT NULL,
                "BotId" varchar(20) NOT NULL,
                "Peer" varchar(24) NOT NULL,
                "EventId" varchar(128) NOT NULL,
                "ActorId" varchar(20) NOT NULL,
                "TargetId" varchar(20) NOT NULL,
                "ActorName" varchar(64) NOT NULL,
                "TargetName" varchar(64) NOT NULL,
                "Action" INTEGER NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "Consumed" {boolean} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_chat_rp_consents_Provider_BotId_EventId"
                ON chat_rp_consents ("Provider","BotId","EventId");
            CREATE INDEX IF NOT EXISTS "IX_chat_rp_consents_ExpiresUtc" ON chat_rp_consents ("ExpiresUtc");
            CREATE TABLE IF NOT EXISTS chat_rp_deliveries (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "Provider" varchar(16) NOT NULL,
                "BotId" varchar(20) NOT NULL,
                "Peer" varchar(24) NOT NULL,
                "EventId" varchar(128) NOT NULL,
                "ActorId" varchar(20) NOT NULL,
                "TargetId" varchar(20) NOT NULL,
                "Caption" varchar(512) NOT NULL,
                "Category" varchar(32) NOT NULL,
                "Status" INTEGER NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_chat_rp_deliveries_Provider_BotId_EventId"
                ON chat_rp_deliveries ("Provider","BotId","EventId");
            CREATE INDEX IF NOT EXISTS "IX_chat_rp_deliveries_Status_ExpiresUtc"
                ON chat_rp_deliveries ("Status","ExpiresUtc");
            CREATE TABLE IF NOT EXISTS messenger_world_commands (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "Provider" varchar(16) NOT NULL,
                "BotId" varchar(20) NOT NULL,
                "Subject" varchar(128) NOT NULL,
                "EventId" varchar(128) NOT NULL,
                "Command" varchar(4000) NOT NULL,
                "LinkedUtc" {timestamp} NOT NULL,
                "OccurredUtc" {timestamp} NOT NULL,
                "ReceivedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "Status" INTEGER NOT NULL,
                "LeaseId" {guid} NULL,
                "LeaseOwner" {guid} NULL,
                "LeaseUntilUtc" {timestamp} NULL,
                "Attempts" INTEGER NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_messenger_world_commands_Provider_BotId_EventId"
                ON messenger_world_commands ("Provider","BotId","EventId");
            CREATE INDEX IF NOT EXISTS "IX_messenger_world_commands_Status_ReceivedUtc"
                ON messenger_world_commands ("Status","ReceivedUtc");
            CREATE INDEX IF NOT EXISTS "IX_messenger_world_commands_ExpiresUtc"
                ON messenger_world_commands ("ExpiresUtc");
            CREATE INDEX IF NOT EXISTS "IX_messenger_world_commands_UserId"
                ON messenger_world_commands ("UserId");
            CREATE TABLE IF NOT EXISTS messenger_poll_checkpoints (
                "Provider" varchar(16) NOT NULL,
                "BotId" varchar(20) NOT NULL,
                "Cursor" varchar(20) NULL,
                "CursorUpdatedUtc" {timestamp} NULL,
                "Owner" {guid} NULL,
                "LeaseUntilUtc" {timestamp} NULL,
                PRIMARY KEY ("Provider","BotId")
            );
            CREATE TABLE IF NOT EXISTS messenger_event_receipts (
                "Provider" varchar(16) NOT NULL,
                "BotId" varchar(20) NOT NULL,
                "EventId" varchar(128) NOT NULL,
                "ReceivedUtc" {timestamp} NOT NULL,
                PRIMARY KEY ("Provider","BotId","EventId")
            );
            CREATE INDEX IF NOT EXISTS "IX_messenger_event_receipts_ReceivedUtc"
                ON messenger_event_receipts ("ReceivedUtc");
            CREATE TABLE IF NOT EXISTS external_login_flows (
                "StateHash" varchar(64) NOT NULL PRIMARY KEY,
                "BrowserHash" varchar(64) NOT NULL,
                "Provider" varchar(16) NOT NULL,
                "ClientId" varchar(20) NOT NULL,
                "RedirectUri" varchar(2048) NOT NULL,
                "ProtectedSecrets" varchar(4096) NOT NULL,
                "StartedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_external_login_flows_ExpiresUtc"
                ON external_login_flows ("ExpiresUtc");
            CREATE INDEX IF NOT EXISTS "IX_external_login_flows_BrowserHash"
                ON external_login_flows ("BrowserHash");
            CREATE TABLE IF NOT EXISTS external_identity_audit (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "SessionId" {guid} NOT NULL,
                "Provider" varchar(16) NOT NULL,
                "Realm" varchar(128) NOT NULL,
                "Action" varchar(16) NOT NULL,
                "OccurredUtc" {timestamp} NOT NULL,
                "RevokedSessions" INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_external_identity_audit_UserId_OccurredUtc"
                ON external_identity_audit ("UserId","OccurredUtc");
            CREATE TABLE IF NOT EXISTS external_link_intents (
                "CodeHash" varchar(64) NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "SessionId" {guid} NOT NULL,
                "Provider" varchar(16) NOT NULL,
                "Realm" varchar(128) NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "VerifiedSubject" varchar(128) NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_external_link_intents_ExpiresUtc"
                ON external_link_intents ("ExpiresUtc");
            CREATE INDEX IF NOT EXISTS "IX_external_link_intents_UserId"
                ON external_link_intents ("UserId");
            CREATE TABLE IF NOT EXISTS external_oauth_flows (
                "StateHash" varchar(64) NOT NULL PRIMARY KEY,
                "BrowserHash" varchar(64) NOT NULL,
                "LinkHash" varchar(64) NOT NULL REFERENCES external_link_intents("CodeHash") ON DELETE CASCADE,
                "Provider" varchar(16) NOT NULL,
                "ClientId" varchar(20) NOT NULL,
                "RedirectUri" varchar(2048) NOT NULL,
                "ProtectedSecrets" varchar(4096) NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_external_oauth_flows_LinkHash"
                ON external_oauth_flows ("LinkHash");
            CREATE INDEX IF NOT EXISTS "IX_external_oauth_flows_ExpiresUtc"
                ON external_oauth_flows ("ExpiresUtc");
            CREATE TABLE IF NOT EXISTS external_identities (
                "Provider" varchar(16) NOT NULL,
                "Realm" varchar(128) NOT NULL,
                "Subject" varchar(128) NOT NULL,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "LinkedUtc" {timestamp} NOT NULL,
                PRIMARY KEY ("Provider","Realm","Subject")
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_external_identities_UserId_Provider_Realm"
                ON external_identities ("UserId","Provider","Realm");
            CREATE TABLE IF NOT EXISTS account_license_acceptances (
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "Version" varchar(80) NOT NULL,
                "AcceptedUtc" {timestamp} NOT NULL,
                PRIMARY KEY ("UserId","Version")
            );
            CREATE TABLE IF NOT EXISTS account_feature_consents (
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "Scope" varchar(40) NOT NULL,
                "PolicyVersion" varchar(40) NOT NULL,
                "Enabled" {boolean} NOT NULL,
                "UpdatedUtc" {timestamp} NOT NULL,
                PRIMARY KEY ("UserId","Scope")
            );
            CREATE TABLE IF NOT EXISTS dark_identity_keys (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "Realm" varchar(128) NULL,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "Kind" varchar(16) NOT NULL,
                "Fingerprint" varchar(64) NOT NULL,
                "PublicKey" varchar(256) NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "RevokedUtc" {timestamp} NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_dark_identity_keys_UserId_Fingerprint" ON dark_identity_keys ("UserId","Fingerprint");
            CREATE TABLE IF NOT EXISTS dark_identity_recovery_reviews (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "ExternalCaseId" {guid} NOT NULL,
                "OpenedBy" {guid} NOT NULL,
                "ReviewedBy" {guid} NULL,
                "Realm" varchar(128) NOT NULL,
                "ReplacementFingerprint" varchar(64) NOT NULL,
                "State" varchar(24) NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "ReviewedUtc" {timestamp} NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_dark_identity_recovery_reviews_ExternalCaseId" ON dark_identity_recovery_reviews ("ExternalCaseId");
            CREATE INDEX IF NOT EXISTS "IX_dark_identity_recovery_reviews_UserId_Realm_ExpiresUtc" ON dark_identity_recovery_reviews ("UserId","Realm","ExpiresUtc");
            CREATE TABLE IF NOT EXISTS dark_identity_recovery_proofs (
                "ReviewId" {guid} NOT NULL PRIMARY KEY REFERENCES dark_identity_recovery_reviews("Id") ON DELETE CASCADE,
                "OperatorId" {guid} NOT NULL,
                "SessionId" {guid} NOT NULL,
                "Nonce" varchar(64) NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "ConsumedUtc" {timestamp} NULL
            );
            CREATE TABLE IF NOT EXISTS dark_identity_challenges (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "TargetMobileAgentId" {guid} NULL,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "SessionId" {guid} NOT NULL,
                "Kind" varchar(16) NOT NULL,
                "Fingerprint" varchar(64) NOT NULL,
                "PublicKey" varchar(256) NOT NULL,
                "Realm" varchar(128) NOT NULL,
                "Nonce" varchar(64) NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL,
                "ConsumedUtc" {timestamp} NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_dark_identity_challenges_UserId_ExpiresUtc" ON dark_identity_challenges ("UserId","ExpiresUtc");
            CREATE TABLE IF NOT EXISTS account_mobile_agents (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "SecretHash" varchar(64) NOT NULL,
                "Name" varchar(100) NOT NULL,
                "Os" varchar(40) NOT NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "LastSeenUtc" {timestamp} NULL,
                "RevokedUtc" {timestamp} NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_account_mobile_agents_UserId" ON account_mobile_agents ("UserId");
            CREATE TABLE IF NOT EXISTS mobile_agent_actions (
                "Id" {guid} NOT NULL PRIMARY KEY,
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "Source" {guid} NOT NULL,
                "Target" {guid} NOT NULL,
                "Action" varchar(32) NOT NULL,
                "State" varchar(32) NOT NULL,
                "Result" varchar(8) NULL,
                "CreatedUtc" {timestamp} NOT NULL,
                "UpdatedUtc" {timestamp} NOT NULL,
                "ExpiresUtc" {timestamp} NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_mobile_agent_actions_UserId_CreatedUtc" ON mobile_agent_actions ("UserId","CreatedUtc");
            CREATE INDEX IF NOT EXISTS "IX_mobile_agent_actions_Target_ExpiresUtc" ON mobile_agent_actions ("Target","ExpiresUtc");
            CREATE TABLE IF NOT EXISTS account_device_grants (
                "UserId" {guid} NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
                "DeviceId" {guid} NOT NULL,
                "GrantId" {guid} NOT NULL,
                "Scope" varchar(40) NOT NULL,
                "PolicyVersion" varchar(40) NOT NULL,
                "GrantedUtc" {timestamp} NOT NULL,
                "RevokedUtc" {timestamp} NULL,
                PRIMARY KEY ("UserId","DeviceId","Scope")
            );
            CREATE TABLE IF NOT EXISTS account_device_grant_history (
                "GrantId" {guid} NOT NULL PRIMARY KEY
            );
            INSERT INTO account_device_grant_history ("GrantId")
                SELECT DISTINCT "GrantId" FROM account_device_grants WHERE 1=1
                ON CONFLICT ("GrantId") DO NOTHING;
            """;
        await db.Database.ExecuteSqlRawAsync(sql,ct);
        // Existing revisions remain unbound until an explicitly authorized new revision.
        if(db.Database.IsNpgsql())
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE workload_key_states ADD COLUMN IF NOT EXISTS \"ClientCertificateSha256\" varchar(43) NOT NULL DEFAULT ''",ct);
        else
        {
            var connection=db.Database.GetDbConnection();var opened=connection.State!=ConnectionState.Open;
            if(opened)await connection.OpenAsync(ct);
            try
            {
                var found=false;
                await using(var command=connection.CreateCommand())
                {
                    command.CommandText="PRAGMA table_info(workload_key_states)";
                    await using var reader=await command.ExecuteReaderAsync(ct);
                    while(await reader.ReadAsync(ct))if(reader.GetString(1)=="ClientCertificateSha256")found=true;
                }
                if(!found)await db.Database.ExecuteSqlRawAsync("ALTER TABLE workload_key_states ADD COLUMN \"ClientCertificateSha256\" varchar(43) NOT NULL DEFAULT ''",ct);
            }
            finally{if(opened)await connection.CloseAsync();}
        }
        if(db.Database.IsNpgsql())
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE dark_identity_challenges ADD COLUMN IF NOT EXISTS \"TargetMobileAgentId\" uuid NULL",ct);
        else
        {
            var connection=db.Database.GetDbConnection();var opened=connection.State!=ConnectionState.Open;
            if(opened)await connection.OpenAsync(ct);
            try
            {
                var found=false;
                await using(var command=connection.CreateCommand())
                {
                    command.CommandText="PRAGMA table_info(dark_identity_challenges)";
                    await using var reader=await command.ExecuteReaderAsync(ct);
                    while(await reader.ReadAsync(ct))if(reader.GetString(1)=="TargetMobileAgentId")found=true;
                }
                if(!found)await db.Database.ExecuteSqlRawAsync("ALTER TABLE dark_identity_challenges ADD COLUMN \"TargetMobileAgentId\" TEXT NULL",ct);
            }
            finally{if(opened)await connection.CloseAsync();}
        }
        // Older pilot keys lack a proven realm. Leave them unbound; never silently promote.
        if(db.Database.IsNpgsql())
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE dark_identity_keys ADD COLUMN IF NOT EXISTS \"Realm\" varchar(128) NULL",ct);
        else
        {
            var connection=db.Database.GetDbConnection();var opened=connection.State!=ConnectionState.Open;
            if(opened)await connection.OpenAsync(ct);
            try
            {
                var hasRealm=false;
                await using(var command=connection.CreateCommand())
                {
                    command.CommandText="PRAGMA table_info(dark_identity_keys)";
                    await using var reader=await command.ExecuteReaderAsync(ct);
                    while(await reader.ReadAsync(ct))if(reader.GetString(1)=="Realm")hasRealm=true;
                }
                if(!hasRealm)await db.Database.ExecuteSqlRawAsync("ALTER TABLE dark_identity_keys ADD COLUMN \"Realm\" TEXT NULL",ct);
            }
            finally{if(opened)await connection.CloseAsync();}
        }
    }
}
