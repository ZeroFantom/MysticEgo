using Microsoft.EntityFrameworkCore;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Npgsql;

namespace Models.Autorization.Data;

/// <summary>Internal explicit pilot, not registered in production, not an API or permission grant.
/// Caller must already be authorized for the exact account/session. Independent capability
/// may invalidate but cannot publish backups. Unknown outcomes leave a durable pending marker.</summary>
public sealed class AuthRecoveryMutationGuard(NpgsqlDataSource mutationStore,string realm)
{
    private async Task<bool> Execute(string sql,Guid operation,CancellationToken ct)
    {
        if(operation==Guid.Empty)throw new InvalidOperationException("Mutation operation ID required.");
        await using var cmd=mutationStore.CreateCommand(sql);
        cmd.Parameters.AddWithValue("realm",realm);
        cmd.Parameters.AddWithValue("operation",operation);
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    public Task<bool> BeginAsync(Guid operation,CancellationToken ct=default)=>
        Execute("SELECT recovery_authority.begin_mutation(@realm,@operation)",operation,ct);

    /// <summary>Trusted host startup only; invalidates recovery evidence before any
    /// runtime or bootstrap write. Only independent offline owner can close this window.</summary>
    public Task<bool> OpenRuntimeWindowAsync(Guid window,CancellationToken ct=default)=>
        Execute("SELECT recovery_authority.open_runtime_window(@realm,@operation)",window,ct);

    /// <summary>Trusted offline startup path only. Uses the same restricted runtime
    /// identity as subsequent guarded mutations. Never removes quarantine.</summary>
    public Task<bool> AdmitRestoredRuntimeAsync(AuthActivationReviewAuthority.Review review,
        AuthBackupEnvelope.Restored candidate,Guid hold,Guid handoff,Guid intent,Guid window,string evidence,CancellationToken ct=default)
    {
        RequireRealm(review.Realm);
        return AuthActivationReviewAuthority.AdmitMeasuredRuntimeAsync(mutationStore,review,candidate,hold,handoff,intent,window,evidence,ct);
    }

    internal Task<bool> CompleteAsync(Guid operation,CancellationToken ct)=>
        Execute("SELECT recovery_authority.complete_mutation(@realm,@operation)",operation,ct);

    public sealed record Outcome(int SessionsRemoved,bool AuthorityConfirmed);

    internal static void RequireClean(AuthDbContext db)
    {
        if(db.Database.CurrentTransaction!=null||db.ChangeTracker.HasChanges()||
            System.Transactions.Transaction.Current!=null)
            throw new InvalidOperationException("Clean authorized Auth mutation required.");
    }

    public Task<Outcome> RevokeSessionAsync(AuthDbContext db,Guid owner,Guid session,Guid operation,CancellationToken ct=default)
    {
        if(session==Guid.Empty)throw new InvalidOperationException("Session required.");
        return RevokeAsync(db,owner,session,operation,ct);
    }

    public Task<Outcome> RevokeAllSessionsAsync(AuthDbContext db,Guid owner,Guid operation,CancellationToken ct=default)=>
        RevokeAsync(db,owner,null,operation,ct);

    public Task<Outcome> RevokeOtherSessionsAsync(AuthDbContext db,Guid owner,Guid current,Guid operation,CancellationToken ct=default)
    {
        if(current==Guid.Empty)throw new InvalidOperationException("Current session required.");
        return RevokeAsync(db,owner,null,operation,ct,current);
    }

    private async Task<Outcome> RevokeAsync(AuthDbContext db,Guid owner,Guid? session,Guid operation,CancellationToken ct,Guid? preserve=null)
    {
        RequireClean(db);
        if(owner==Guid.Empty)throw new InvalidOperationException("Owner required.");
        if(!await BeginAsync(operation,ct))throw new InvalidOperationException("Recovery mutation admission denied.");
        int removed;
        // The commit receipt and mutation have the same transaction. No receipt is ever
        // manufactured by reconciliation or inferred from the absence of a session.
        await using(var tx=await db.Database.BeginTransactionAsync(ct))
        {
            removed=0;
            if(await AccountLifecycleLock.AcquireAsync(db,owner,ct))
            {
                var query=db.RefreshTokens.Where(x=>x.UserId==owner);
                if(session.HasValue)query=query.Where(x=>x.SessionId==session.Value);
                if(preserve.HasValue)query=query.Where(x=>x.SessionId==null||x.SessionId!=preserve.Value);
                removed=await query.ExecuteDeleteAsync(ct);
            }
            RecordCommittedMutation(db, operation, preserve.HasValue ? "revoke-other-sessions" : session.HasValue ? "revoke-session" : "revoke-all-sessions", removed);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        // Completion errors propagate. The committed receipt is the only supported
        // reconciliation evidence. Never retry a mutation using an existing operation ID.
        return new(removed,await CompleteAsync(operation,ct));
    }

    internal void RequireRealm(string expectedRealm)
    {
        if(!string.Equals(realm,expectedRealm,StringComparison.Ordinal))
            throw new InvalidOperationException("Recovery authority realm mismatch.");
    }

    internal const string DeviceGrantApprove = "approve-device-grant";
    internal const string DeviceGrantRevoke = "revoke-device-grant";
    internal const string DeviceScopeWithdraw = "withdraw-device-scope";
    internal const string MobileAgentEnrollment = "enroll-mobile-agent";
    internal const string MobileAgentRevocation = "revoke-mobile-agent";
    internal const string ManagedIdentityAuthentication = "authenticate-managed-identity";
    internal const string WorkloadExchange = "exchange-workload-proof";
    internal const string ManagedIdentityProvision = "provision-managed-identity";
    internal const string ManagedIdentityRevoke = "revoke-managed-identity";
    internal const string WorkloadRevision = "workload-key-revision";
    internal const string CandidateEnrollment = "enroll-candidate-key";
    internal const string CandidateRevocation = "revoke-candidate-key";
    internal const string RootProvisioning = "provision-root";
    internal const string RootReplacement = "replace-root";
    internal const string RootRevocation = "revoke-root";
    internal const string PasskeyRegistration = "register-passkey";
    internal const string PasskeyRetirement = "retire-passkey";
    internal const string TotpRecovery = "recover-totp";
    internal const string TotpActivation = "activate-totp";
    internal const string TotpRetirement = "retire-totp";
    internal const string RoleCreation = "create-role";
    internal const string RoleDefinitionUpdate = "update-role-definition";
    internal const string RoleDeletion = "delete-role";
    internal const string RolePermissionsReplacement = "replace-role-permissions";
    internal const string RoleAssignment = "assign-role";
    internal const string RoleUnassignment = "unassign-role";
    internal const string AccountReactivation = "reactivate-account";
    internal const string AccountDeactivation = "deactivate-account";
    internal const string AdministratorPasswordReset = "admin-reset-password";
    internal const string PasswordChange = "change-password";

    internal void RecordCommittedMutation(AuthDbContext db, Guid operation, string kind, int removed)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Mutation receipt requires an Auth transaction.");
        db.Set<AuthRecoveryMutationReceipt>().Add(new AuthRecoveryMutationReceipt
        {
            Realm = realm,
            OperationId = operation,
            Kind = kind,
            SessionsRemoved = removed
        });
    }

    /// <summary>Trusted offline coordinator only. The caller must provide the original authoritative
    /// live Auth database, never a restored copy, replica or client-provided connection.
    /// No receipt means no completion; no mutation or backup publication occurs here.
    /// False also covers an already-completed or unknown authority marker.</summary>
    public async Task<bool> ReconcileCommittedAsync(AuthDbContext liveAuth,Guid operation,CancellationToken ct=default)
    {
        RequireClean(liveAuth);
        if(operation==Guid.Empty)return false;
        var receipt=await liveAuth.Set<AuthRecoveryMutationReceipt>().AsNoTracking()
            .SingleOrDefaultAsync(x=>x.Realm==realm&&x.OperationId==operation,ct);
        if(receipt is null||receipt.SessionsRemoved<0||
            receipt.Kind is not ("revoke-session" or "revoke-all-sessions" or "revoke-other-sessions" or "logout-refresh" or "refresh-rotation" or "refresh-replay" or "create-account" or "password-session" or "mfa-session" or "passkey-session" or "desktop-session" or "external-session" or "external-link" or "external-unlink" or "consent-review" or "public-registration" or "verified-phone-link" or PasswordChange or AdministratorPasswordReset
                or AccountDeactivation or AccountReactivation or RoleUnassignment or RoleAssignment or RolePermissionsReplacement or RoleDefinitionUpdate or RoleDeletion or RoleCreation or TotpActivation or TotpRetirement or TotpRecovery or PasskeyRegistration or PasskeyRetirement or CandidateEnrollment or CandidateRevocation or RootProvisioning or RootReplacement or RootRevocation or WorkloadRevision or WorkloadExchange or ManagedIdentityAuthentication or ManagedIdentityProvision or ManagedIdentityRevoke or MobileAgentEnrollment or MobileAgentRevocation or DeviceGrantRevoke or DeviceScopeWithdraw or DeviceGrantApprove))return false;
        return await CompleteAsync(operation,ct);
    }
}
