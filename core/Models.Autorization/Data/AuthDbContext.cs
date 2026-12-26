using Microsoft.EntityFrameworkCore;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Data
{
    public sealed class AuthDbContext : DbContext
    {
        public AuthDbContext(DbContextOptions<AuthDbContext> options) : base(options) { }

        public DbSet<AuditRegistrationAcceptance> AuditRegistrationAcceptances => Set<AuditRegistrationAcceptance>();
        public DbSet<AccountLicenseAcceptance> AccountLicenseAcceptances => Set<AccountLicenseAcceptance>();
        public DbSet<AccountFeatureConsent> AccountFeatureConsents => Set<AccountFeatureConsent>();
        public DbSet<AccountDeviceGrant> AccountDeviceGrants => Set<AccountDeviceGrant>();
        public DbSet<DarkIdentityKey> DarkIdentityKeys => Set<DarkIdentityKey>();
        public DbSet<DarkIdentityChallenge> DarkIdentityChallenges => Set<DarkIdentityChallenge>();
        public DbSet<DarkIdentityRecoveryProof> DarkIdentityRecoveryProofs => Set<DarkIdentityRecoveryProof>();
        public DbSet<DarkIdentityRecoveryReview> DarkIdentityRecoveryReviews => Set<DarkIdentityRecoveryReview>();
        public DbSet<AccountMobileAgent> AccountMobileAgents => Set<AccountMobileAgent>();
        public DbSet<MobileAgentAction> MobileAgentActions => Set<MobileAgentAction>();
        public DbSet<TelegramMiniSession> TelegramMiniSessions => Set<TelegramMiniSession>();
        public DbSet<ChatRpPreference> ChatRpPreferences => Set<ChatRpPreference>();
        public DbSet<ChatRpConsent> ChatRpConsents => Set<ChatRpConsent>();
        public DbSet<ChatRpDelivery> ChatRpDeliveries => Set<ChatRpDelivery>();
        public DbSet<MessengerWorldCommand> MessengerWorldCommands => Set<MessengerWorldCommand>();
        public DbSet<MessengerEventReceipt> MessengerEventReceipts => Set<MessengerEventReceipt>();
        public DbSet<MessengerPollCheckpoint> MessengerPollCheckpoints => Set<MessengerPollCheckpoint>();
        public DbSet<ExternalLoginFlow> ExternalLoginFlows => Set<ExternalLoginFlow>();
        public DbSet<ExternalIdentityAudit> ExternalIdentityAudits => Set<ExternalIdentityAudit>();
        public DbSet<ExternalOAuthFlow> ExternalOAuthFlows => Set<ExternalOAuthFlow>();
        public DbSet<ExternalLinkIntent> ExternalLinkIntents => Set<ExternalLinkIntent>();
        public DbSet<ExternalIdentity> ExternalIdentities => Set<ExternalIdentity>();
        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<Tool> Tools => Set<Tool>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<ConsumedRefreshToken> ConsumedRefreshTokens => Set<ConsumedRefreshToken>();
        public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
        public DbSet<ManagedIdentity> ManagedIdentities => Set<ManagedIdentity>();

        protected override void OnModelCreating(ModelBuilder mb)
        {
            base.OnModelCreating(mb);
            mb.Entity<AuthRecoveryMutationReceipt>(e =>
            {
                e.ToTable("auth_recovery_mutation_receipts");
                e.HasKey(x=>new{x.Realm,x.OperationId});
                e.Property(x=>x.Realm).HasMaxLength(128).IsRequired();
                e.Property(x=>x.Kind).HasMaxLength(32).IsRequired();
            });
            mb.Entity<KycRecoveryDecision>(e =>
            {
                e.ToTable("kyc_recovery_decisions");
                e.HasKey(x=>x.CaseId);
                e.Property(x=>x.CaseId).ValueGeneratedNever();
                e.HasIndex(x=>x.PreviousAttemptId).IsUnique();
                e.HasIndex(x=>x.NewAttemptId).IsUnique();
                e.HasIndex(x=>x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<PersonAgeEvidence>(e =>
            {
                e.ToTable("person_age_evidence");
                e.HasKey(x=>new{x.PersonId,x.Threshold,x.PolicyRevision});
                e.Property(x=>x.IssuerId).HasMaxLength(64).IsRequired();
                e.Property(x=>x.Version).IsConcurrencyToken();
                e.HasOne<PersonAccountBinding>().WithMany().HasForeignKey(x=>x.PersonId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<KycIdentityDecision>(e =>
            {
                e.ToTable("kyc_identity_decisions");
                e.HasKey(x=>x.AttemptId);
                e.Property(x=>x.AttemptId).ValueGeneratedNever();
                e.HasIndex(x=>x.ReviewCaseId).IsUnique();
                e.HasIndex(x=>x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<KycWebhookReceipt>(e =>
            {
                e.ToTable("kyc_webhook_receipts");
                e.HasKey(x=>new{x.ProviderId,x.EventId});
                e.Property(x=>x.ProviderId).HasMaxLength(64).IsRequired();
                e.Property(x=>x.EventId).HasMaxLength(128).IsRequired();
                e.Property(x=>x.BodyDigest).HasMaxLength(64).IsRequired();
                e.HasIndex(x=>x.AttemptId);
            });
            mb.Entity<IdentityWorkerHeartbeat>(e =>
            {
                e.ToTable("identity_worker_heartbeats");
                e.HasKey(x=>x.InstanceId);
                e.Property(x=>x.InstanceId).ValueGeneratedNever();
                e.HasIndex(x=>x.SeenUtc);
            });
            mb.Entity<IdentityMetricHour>(e =>
            {
                e.ToTable("identity_metric_hours");
                e.HasKey(x=>new{x.HourUtc,x.Outcome,x.ErrorCode,x.DurationBand});
                e.Property(x=>x.Outcome).HasMaxLength(16).IsRequired();
                e.Property(x=>x.ErrorCode).HasMaxLength(32).IsRequired();
                e.Property(x=>x.DurationBand).HasMaxLength(16).IsRequired();
            });
            mb.Entity<KycWebhookWork>(e =>
            {
                e.ToTable("kyc_webhook_work");
                e.HasKey(x=>new{x.ProviderId,x.EventId});
                e.Property(x=>x.ProviderId).HasMaxLength(64).IsRequired();
                e.Property(x=>x.EventId).HasMaxLength(128).IsRequired();
                e.Property(x=>x.State).HasMaxLength(16).IsRequired();
                e.Property(x=>x.LastErrorCode).HasMaxLength(32).IsRequired();
                e.HasIndex(x=>new{x.ProviderId,x.State,x.NextAttemptUtc});
                e.HasOne<KycWebhookReceipt>().WithMany().HasForeignKey(x=>new{x.ProviderId,x.EventId}).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<KycProviderEvidence>(e =>
            {
                e.ToTable("kyc_provider_evidence");
                e.HasKey(x=>x.AttemptId);
                e.Property(x=>x.AttemptId).ValueGeneratedNever();
                e.Property(x=>x.ProviderId).HasMaxLength(64).IsRequired();
                e.Property(x=>x.ProviderReference).HasMaxLength(160).IsRequired();
                e.Property(x=>x.Version).IsConcurrencyToken();
                e.HasIndex(x=>new{x.ProviderId,x.ProviderReference}).IsUnique();
                e.HasIndex(x=>x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<AccountKycState>(e =>
            {
                e.ToTable("account_kyc_states");
                e.HasKey(x=>x.UserId);
                e.Property(x=>x.UserId).ValueGeneratedNever();
                e.Property(x=>x.State).HasMaxLength(24).IsRequired();
                e.Property(x=>x.Revision).IsConcurrencyToken();
                e.HasIndex(x=>x.AttemptId).IsUnique();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<PersonAccountBinding>(e =>
            {
                e.ToTable("person_account_bindings");
                e.HasKey(x=>x.PersonId);
                e.Property(x=>x.PersonId).ValueGeneratedNever();
                e.HasIndex(x=>x.UserId).IsUnique();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Restrict);
            });
            mb.Entity<AccountPasskey>(e =>
            {
                e.ToTable("account_passkeys");e.HasKey(x=>x.CredentialHash);
                e.Property(x=>x.CredentialHash).HasMaxLength(64);
                e.Property(x=>x.Realm).HasMaxLength(128);
                e.Property(x=>x.RpId).HasMaxLength(253);
                e.Property(x=>x.CredentialId).HasMaxLength(2048);
                e.Property(x=>x.PublicKey).HasMaxLength(4096);
                e.HasIndex(x=>x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<PasskeyCeremony>(e =>
            {
                e.ToTable("passkey_ceremonies");e.HasKey(x=>x.UserId);
                e.HasIndex(x=>x.Id).IsUnique();
                e.Property(x=>x.Realm).HasMaxLength(128);
                e.Property(x=>x.Origin).HasMaxLength(512);
                e.Property(x=>x.Purpose).HasMaxLength(16);
                e.Property(x=>x.OptionsJson).HasMaxLength(65536);
                e.Property(x=>x.CredentialFingerprint).HasMaxLength(64);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<MfaPasswordWindow>(e =>
            {
                e.ToTable("mfa_password_windows");
                e.HasKey(x=>x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<MfaLifecycleWindow>(e =>
            {
                e.ToTable("mfa_lifecycle_windows");
                e.HasKey(x=>x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<TotpEnrollment>(e =>
            {
                e.ToTable("totp_enrollments");
                e.HasKey(x=>x.UserId);
                e.Property(x=>x.Realm).HasMaxLength(256).IsRequired();
                e.Property(x=>x.ProtectedSeed).HasMaxLength(2048).IsRequired();
                e.Property(x=>x.CredentialFingerprint).HasMaxLength(64).IsRequired();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<MfaLoginChallenge>(e =>
            {
                e.ToTable("mfa_login_challenges");
                e.HasKey(x=>x.UserId);
                e.HasIndex(x=>x.ChallengeHash).IsUnique();
                e.Property(x=>x.ChallengeHash).HasMaxLength(64).IsRequired();
                e.Property(x=>x.CredentialFingerprint).HasMaxLength(64).IsRequired();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<AccountTotpFactor>(e =>
            {
                e.ToTable("account_totp_factors");
                e.HasKey(x=>x.UserId);
                e.HasIndex(x=>x.FactorId).IsUnique();
                e.Property(x=>x.ProtectedSeed).HasMaxLength(2048).IsRequired();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<WorkloadKeyState>(e =>
            {
                e.ToTable("workload_key_states");
                e.HasKey(x=>x.IdentityId);
                e.Property(x=>x.KeyId).HasMaxLength(43).IsRequired();
                e.Property(x=>x.ClientCertificateSha256).HasMaxLength(43).HasDefaultValue("").IsRequired();
                e.HasIndex(x=>x.KeyId).IsUnique();
                e.HasOne<ManagedIdentity>().WithMany().HasForeignKey(x=>x.IdentityId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<WorkloadProofReceipt>(e =>
            {
                e.ToTable("workload_proof_receipts");
                e.HasKey(x=>new{x.IdentityId,x.Nonce});
                e.HasIndex(x=>x.ExpiresUtc);
                e.HasOne<ManagedIdentity>().WithMany().HasForeignKey(x=>x.IdentityId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<ManagedIdentity>(e => { e.ToTable("managed_identities"); e.HasKey(x=>x.Id); e.Property(x=>x.Name).HasMaxLength(160).IsRequired(); e.Property(x=>x.Kind).HasMaxLength(16).IsRequired(); e.Property(x=>x.SecretHash).HasMaxLength(200).IsRequired(); e.HasIndex(x=>x.Kind); });

            mb.Entity<TelegramMiniSession>(e =>
            {
                e.ToTable("telegram_mini_sessions");
                e.HasKey(x=>x.ProofKey);
                e.Property(x=>x.ProofKey).HasMaxLength(64);
                e.Property(x=>x.TokenHash).HasMaxLength(64);
                e.Property(x=>x.BotId).HasMaxLength(20);
                e.Property(x=>x.Subject).HasMaxLength(20);
                e.HasIndex(x=>x.TokenHash).IsUnique();
                e.HasIndex(x=>x.RetainUntilUtc);
                e.HasIndex(x=>x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });

            mb.Entity<ChatRpPreference>(e =>
            {
                e.ToTable("chat_rp_preferences");
                e.HasKey(x=>new{x.Provider,x.BotId,x.Peer,x.Subject});
                e.Property(x=>x.Provider).HasMaxLength(16);
                e.Property(x=>x.BotId).HasMaxLength(20);
                e.Property(x=>x.Peer).HasMaxLength(24);
                e.Property(x=>x.Subject).HasMaxLength(20);
            });

            mb.Entity<ChatRpConsent>(e =>
            {
                e.ToTable("chat_rp_consents");
                e.HasKey(x=>x.Id);
                e.Property(x=>x.Provider).HasMaxLength(16);
                e.Property(x=>x.BotId).HasMaxLength(20);
                e.Property(x=>x.Peer).HasMaxLength(24);
                e.Property(x=>x.EventId).HasMaxLength(128);
                e.Property(x=>x.ActorId).HasMaxLength(20);
                e.Property(x=>x.TargetId).HasMaxLength(20);
                e.Property(x=>x.ActorName).HasMaxLength(64);
                e.Property(x=>x.TargetName).HasMaxLength(64);
                e.HasIndex(x=>new{x.Provider,x.BotId,x.EventId}).IsUnique();
                e.HasIndex(x=>x.ExpiresUtc);
            });

            mb.Entity<ChatRpDelivery>(e =>
            {
                e.ToTable("chat_rp_deliveries");
                e.HasKey(x=>x.Id);
                e.Property(x=>x.Provider).HasMaxLength(16).IsRequired();
                e.Property(x=>x.BotId).HasMaxLength(20).IsRequired();
                e.Property(x=>x.Peer).HasMaxLength(24).IsRequired();
                e.Property(x=>x.EventId).HasMaxLength(128).IsRequired();
                e.Property(x=>x.ActorId).HasMaxLength(20).IsRequired();
                e.Property(x=>x.TargetId).HasMaxLength(20).IsRequired();
                e.Property(x=>x.Caption).HasMaxLength(512).IsRequired();
                e.Property(x=>x.Category).HasMaxLength(32).IsRequired();
                e.HasIndex(x=>new{x.Provider,x.BotId,x.EventId}).IsUnique();
                e.HasIndex(x=>new{x.Status,x.ExpiresUtc});
            });

            mb.Entity<MessengerWorldCommand>(e =>
            {
                e.ToTable("messenger_world_commands");
                e.HasKey(x => x.Id);
                e.Property(x => x.Provider).HasMaxLength(16).IsRequired();
                e.Property(x => x.BotId).HasMaxLength(20).IsRequired();
                e.Property(x => x.Subject).HasMaxLength(128).IsRequired();
                e.Property(x => x.EventId).HasMaxLength(128).IsRequired();
                e.Property(x => x.Command).HasMaxLength(4000).IsRequired();
                e.HasIndex(x => new { x.Provider, x.BotId, x.EventId }).IsUnique();
                e.HasIndex(x => new { x.Status, x.ReceivedUtc });
                e.HasIndex(x => x.ExpiresUtc);
                e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            });

            mb.Entity<MessengerPollCheckpoint>(e =>
            {
                e.ToTable("messenger_poll_checkpoints");
                e.HasKey(x => new { x.Provider, x.BotId });
                e.Property(x => x.Provider).HasMaxLength(16);
                e.Property(x => x.BotId).HasMaxLength(20);
                e.Property(x => x.Cursor).HasMaxLength(20);
            });

            mb.Entity<MessengerEventReceipt>(e =>
            {
                e.ToTable("messenger_event_receipts");
                e.HasKey(x => new { x.Provider, x.BotId, x.EventId });
                e.Property(x => x.Provider).HasMaxLength(16);
                e.Property(x => x.BotId).HasMaxLength(20);
                e.Property(x => x.EventId).HasMaxLength(128);
                e.HasIndex(x => x.ReceivedUtc);
            });

            mb.Entity<ExternalLoginFlow>(e =>
            {
                e.ToTable("external_login_flows");
                e.HasKey(x => x.StateHash);
                e.Property(x => x.StateHash).HasMaxLength(64);
                e.Property(x => x.BrowserHash).HasMaxLength(64).IsRequired();
                e.Property(x => x.Provider).HasMaxLength(16).IsRequired();
                e.Property(x => x.ClientId).HasMaxLength(20).IsRequired();
                e.Property(x => x.RedirectUri).HasMaxLength(2048).IsRequired();
                e.Property(x => x.ProtectedSecrets).HasMaxLength(4096).IsRequired();
                e.HasIndex(x => x.ExpiresUtc);
                e.HasIndex(x => x.BrowserHash);
            });

            mb.Entity<ExternalIdentityAudit>(e =>
            {
                e.ToTable("external_identity_audit");
                e.HasKey(x => x.Id);
                e.Property(x => x.Provider).HasMaxLength(16).IsRequired();
                e.Property(x => x.Realm).HasMaxLength(128).IsRequired();
                e.Property(x => x.Action).HasMaxLength(16).IsRequired();
                e.HasIndex(x => new { x.UserId, x.OccurredUtc });
                e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            });

            mb.Entity<ExternalOAuthFlow>(e =>
            {
                e.ToTable("external_oauth_flows");
                e.HasKey(x => x.StateHash);
                e.Property(x => x.StateHash).HasMaxLength(64);
                e.Property(x => x.BrowserHash).HasMaxLength(64).IsRequired();
                e.Property(x => x.LinkHash).HasMaxLength(64).IsRequired();
                e.Property(x => x.Provider).HasMaxLength(16).IsRequired();
                e.Property(x => x.ClientId).HasMaxLength(20).IsRequired();
                e.Property(x => x.RedirectUri).HasMaxLength(2048).IsRequired();
                e.Property(x => x.ProtectedSecrets).HasMaxLength(4096).IsRequired();
                e.HasIndex(x => x.LinkHash).IsUnique();
                e.HasIndex(x => x.ExpiresUtc);
                e.HasOne<ExternalLinkIntent>().WithMany().HasForeignKey(x => x.LinkHash).OnDelete(DeleteBehavior.Cascade);
            });

            mb.Entity<ExternalLinkIntent>(e =>
            {
                e.ToTable("external_link_intents");
                e.HasKey(x => x.CodeHash);
                e.Property(x => x.CodeHash).HasMaxLength(64);
                e.Property(x => x.Provider).HasMaxLength(16).IsRequired();
                e.Property(x => x.Realm).HasMaxLength(128).IsRequired();
                e.Property(x => x.VerifiedSubject).HasMaxLength(128);
                e.HasIndex(x => x.ExpiresUtc);
                e.HasIndex(x => x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            });

            mb.Entity<ExternalIdentity>(e =>
            {
                e.ToTable("external_identities");
                e.HasKey(x => new { x.Provider, x.Realm, x.Subject });
                e.Property(x => x.Provider).HasMaxLength(16).IsRequired();
                e.Property(x => x.Realm).HasMaxLength(128).IsRequired();
                e.Property(x => x.Subject).HasMaxLength(128).IsRequired();
                e.HasIndex(x => new { x.UserId, x.Provider, x.Realm }).IsUnique();
                e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            });

            mb.Entity<User>(e =>
            {
                e.ToTable("users");
                e.HasKey(x => x.Id);
                e.Property(x => x.Login).HasMaxLength(100).IsRequired();
                e.Property(x => x.PasswordHash).HasMaxLength(200).IsRequired();
                e.Property(x => x.Nickname).HasMaxLength(100);
                e.Property(x => x.AvatarUrl).HasMaxLength(500);
                e.Property(x => x.StatusText).HasMaxLength(200);

                e.HasIndex(x => x.Login).IsUnique();
                e.HasIndex(x => x.IsActive);
                e.HasIndex(x => x.CreatedByUserId);
            });

            mb.Entity<AuditRegistrationAcceptance>(e =>
            {
                e.ToTable("audit_registration_acceptances");
                e.HasKey(x => x.UserId);
                e.Property(x => x.TermsVersion).HasMaxLength(40).IsRequired();
                e.Property(x => x.PrivacyVersion).HasMaxLength(40).IsRequired();
                e.HasOne<User>().WithOne()
                    .HasForeignKey<AuditRegistrationAcceptance>(x => x.UserId)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            mb.Entity<AccountLicenseAcceptance>(e =>
            {
                e.ToTable("account_license_acceptances"); e.HasKey(x=>new{x.UserId,x.Version});
                e.Property(x=>x.Version).HasMaxLength(80).IsRequired();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<AccountFeatureConsent>(e =>
            {
                e.ToTable("account_feature_consents"); e.HasKey(x=>new{x.UserId,x.Scope});
                e.Property(x=>x.Scope).HasMaxLength(40).IsRequired();
                e.Property(x=>x.PolicyVersion).HasMaxLength(40).IsRequired();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<MobileAgentAction>(e =>
            {
                e.ToTable("mobile_agent_actions");e.HasKey(x=>x.Id);
                e.Property(x=>x.Action).HasMaxLength(32).IsRequired();
                e.Property(x=>x.State).HasMaxLength(32).IsRequired();
                e.Property(x=>x.Result).HasMaxLength(8);
                e.HasIndex(x=>new{x.UserId,x.CreatedUtc});
                e.HasIndex(x=>new{x.Target,x.ExpiresUtc});
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<DarkIdentityMfaRecovery>(e =>
            {
                e.ToTable("dark_identity_mfa_recoveries");
                e.HasKey(x=>x.UserId);
                e.HasIndex(x=>x.ChallengeId).IsUnique();
                e.Property(x=>x.ProtectedSeed).HasMaxLength(2048).IsRequired();
                e.Property(x=>x.CredentialFingerprint).HasMaxLength(64).IsRequired();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<DarkIdentityRootChallenge>(e =>
            {
                e.ToTable("dark_identity_root_challenges");
                e.HasKey(x=>x.UserId);
                e.HasIndex(x=>x.Id).IsUnique();
                e.Property(x=>x.Realm).HasMaxLength(128).IsRequired();
                e.Property(x=>x.Kind).HasMaxLength(16).IsRequired();
                e.Property(x=>x.Fingerprint).HasMaxLength(64).IsRequired();
                e.Property(x=>x.OperationDigest).HasMaxLength(64).IsRequired();
                e.Property(x=>x.Nonce).HasMaxLength(64).IsRequired();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<DarkIdentityRootHistory>(e =>
            {
                e.ToTable("dark_identity_root_history");
                e.HasKey(x=>x.Fingerprint);
                e.Property(x=>x.Fingerprint).HasMaxLength(64);
                e.Property(x=>x.Kind).HasMaxLength(16).IsRequired();
                e.HasIndex(x=>new{x.ProvisioningId,x.Kind}).IsUnique();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<DarkIdentityRootKey>(e =>
            {
                e.ToTable("dark_identity_root_keys");
                e.HasKey(x=>new{x.UserId,x.Kind});
                e.Property(x=>x.Kind).HasMaxLength(16).IsRequired();
                e.Property(x=>x.Realm).HasMaxLength(128).IsRequired();
                e.Property(x=>x.Fingerprint).HasMaxLength(64).IsRequired();
                e.Property(x=>x.PublicKey).HasMaxLength(256).IsRequired();
                e.HasIndex(x=>x.Fingerprint).IsUnique();
                e.HasIndex(x=>new{x.ProvisioningId,x.Kind}).IsUnique();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<DarkIdentityKey>(e =>
            {
                e.ToTable("dark_identity_keys");e.HasKey(x=>x.Id);
                e.Property(x=>x.Realm).HasMaxLength(128);
                e.Property(x=>x.Kind).HasMaxLength(16).IsRequired();
                e.Property(x=>x.Fingerprint).HasMaxLength(64).IsRequired();
                e.Property(x=>x.PublicKey).HasMaxLength(256).IsRequired();
                e.HasIndex(x=>new{x.UserId,x.Fingerprint}).IsUnique();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<DarkIdentityRecoveryReview>(e =>
            {
                e.ToTable("dark_identity_recovery_reviews");e.HasKey(x=>x.Id);
                e.Property(x=>x.Realm).HasMaxLength(128).IsRequired();
                e.Property(x=>x.ReplacementFingerprint).HasMaxLength(64).IsRequired();
                e.Property(x=>x.State).HasMaxLength(24).IsRequired();
                e.HasIndex(x=>x.ExternalCaseId).IsUnique();
                e.HasIndex(x=>new{x.UserId,x.Realm,x.ExpiresUtc});
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<DarkIdentityRecoveryProof>(e =>
            {
                e.ToTable("dark_identity_recovery_proofs");e.HasKey(x=>x.ReviewId);
                e.Property(x=>x.Nonce).HasMaxLength(64).IsRequired();
                e.HasOne<DarkIdentityRecoveryReview>().WithOne().HasForeignKey<DarkIdentityRecoveryProof>(x=>x.ReviewId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<DarkIdentityChallenge>(e =>
            {
                e.ToTable("dark_identity_challenges");e.HasKey(x=>x.Id);
                e.Property(x=>x.Kind).HasMaxLength(16).IsRequired();
                e.Property(x=>x.Fingerprint).HasMaxLength(64).IsRequired();
                e.Property(x=>x.PublicKey).HasMaxLength(256).IsRequired();
                e.Property(x=>x.Realm).HasMaxLength(128).IsRequired();
                e.Property(x=>x.Nonce).HasMaxLength(64).IsRequired();
                e.HasIndex(x=>new{x.UserId,x.ExpiresUtc});
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<AccountMobileAgent>(e =>
            {
                e.ToTable("account_mobile_agents");e.HasKey(x=>x.Id);
                e.Property(x=>x.SecretHash).HasMaxLength(64).IsRequired();
                e.Property(x=>x.Name).HasMaxLength(100).IsRequired();
                e.Property(x=>x.Os).HasMaxLength(40).IsRequired();
                e.HasIndex(x=>x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<AccountDeviceGrantHistory>(e =>
            {
                e.ToTable("account_device_grant_history"); e.HasKey(x=>x.GrantId);
                e.Property(x=>x.GrantId).ValueGeneratedNever();
            });
            mb.Entity<AccountDeviceGrant>(e =>
            {
                e.ToTable("account_device_grants"); e.HasKey(x=>new{x.UserId,x.DeviceId,x.Scope});
                e.Property(x=>x.Scope).HasMaxLength(40).IsRequired();
                e.Property(x=>x.PolicyVersion).HasMaxLength(40).IsRequired();
                e.HasOne<User>().WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<Role>(e =>
            {
                e.ToTable("roles");
                e.HasKey(x => x.Id);
                e.Property(x => x.Code).HasMaxLength(100).IsRequired();
                e.Property(x => x.DisplayName).HasMaxLength(200).IsRequired();
                e.Property(x => x.Description).HasMaxLength(1000);

                e.HasIndex(x => x.Code).IsUnique();
                e.HasIndex(x => x.Priority);
                e.HasIndex(x => x.IsHidden);
            });

            mb.Entity<Permission>(e =>
            {
                e.ToTable("permissions");
                e.HasKey(x => x.Id);
                e.Property(x => x.Code).HasMaxLength(200).IsRequired();
                e.Property(x => x.DisplayName).HasMaxLength(300).IsRequired();
                e.Property(x => x.Description).HasMaxLength(2000);
                e.Property(x => x.Category).HasMaxLength(100);
                e.Property(x => x.ControllerName).HasMaxLength(200);

                e.HasIndex(x => x.Code).IsUnique();
                e.HasIndex(x => x.Category);
                e.HasIndex(x => x.IsSystem);
            });

            mb.Entity<Tool>(e =>
            {
                e.ToTable("tools");
                e.HasKey(x => x.Id);
                e.Property(x => x.Code).HasMaxLength(300).IsRequired();
                e.Property(x => x.DisplayName).HasMaxLength(300);
                e.Property(x => x.Description).HasMaxLength(2000);
                e.Property(x => x.HttpMethod).HasMaxLength(10);
                e.Property(x => x.PathTemplate).HasMaxLength(500);

                e.HasOne(x => x.Permission)
                    .WithMany(p => p.Tools)
                    .HasForeignKey(x => x.PermissionId)
                    .OnDelete(DeleteBehavior.Cascade);

                e.HasIndex(x => x.Code).IsUnique();
                e.HasIndex(x => x.PermissionId);
                e.HasIndex(x => x.IsEnabled);
            });

            mb.Entity<RolePermission>(e =>
            {
                e.ToTable("role_permissions");
                e.HasKey(x => new { x.RoleId, x.PermissionId });

                e.HasOne(x => x.Role).WithMany(r => r.RolePermissions)
                    .HasForeignKey(x => x.RoleId).OnDelete(DeleteBehavior.Cascade);
                e.HasOne(x => x.Permission).WithMany(p => p.RolePermissions)
                    .HasForeignKey(x => x.PermissionId).OnDelete(DeleteBehavior.Cascade);
            });

            mb.Entity<UserRole>(e =>
            {
                e.ToTable("user_roles");
                e.HasKey(x => new { x.UserId, x.RoleId });

                e.HasOne(x => x.User).WithMany(u => u.UserRoles)
                    .HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
                e.HasOne(x => x.Role).WithMany(r => r.UserRoles)
                    .HasForeignKey(x => x.RoleId).OnDelete(DeleteBehavior.Cascade);

                e.HasIndex(x => x.UserId);
                e.HasIndex(x => x.RoleId);
            });

            mb.Entity<ConsumedRefreshToken>(e =>
            {
                e.ToTable("consumed_refresh_tokens");
                e.HasKey(x => x.TokenHash);
                e.Property(x => x.TokenHash).HasMaxLength(64);
                e.HasIndex(x => x.ExpiresUtc);
                e.HasIndex(x => x.UserId);
                e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            });
            mb.Entity<RefreshToken>(e =>
            {
                e.ToTable("refresh_tokens");
                e.HasKey(x => x.Id);
                e.Property(x => x.Token).HasMaxLength(500).IsRequired().IsConcurrencyToken();
                e.HasIndex(x => x.SessionId).IsUnique();
                e.Property(x => x.CreatedByIp).HasMaxLength(64);
                e.Property(x => x.UserAgent).HasMaxLength(500);

                e.HasOne(x => x.User).WithMany(u => u.RefreshTokens)
                    .HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);

                e.HasIndex(x => x.Token).IsUnique();
                e.HasIndex(x => x.UserId);
                e.HasIndex(x => x.ExpiresAt);
            });
        }
    }
}