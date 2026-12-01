using Microsoft.EntityFrameworkCore;
using Models.Autorization.Security;
using Npgsql;

namespace Models.Autorization.Data;

/// <summary>Internal explicit pilot. Not registered in production, not an API or permission grant.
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

    private Task<bool> CompleteAsync(Guid operation,CancellationToken ct)=>
        Execute("SELECT recovery_authority.complete_mutation(@realm,@operation)",operation,ct);

    public sealed record Outcome(int SessionsRemoved,bool AuthorityConfirmed);

    /// <summary>First controlled mutation: revoke one account session. Explicit transaction,
    /// account lock and exact owner/session predicates. Never use an existing transaction.
    /// No blind retries; uncertain DB or authority result requires independent reconciliation.</summary>
    public async Task<Outcome> RevokeSessionAsync(AuthDbContext db,Guid owner,Guid session,Guid operation,CancellationToken ct=default)
    {
        if(owner==Guid.Empty||session==Guid.Empty||db.Database.CurrentTransaction!=null||
            db.ChangeTracker.HasChanges())throw new InvalidOperationException("Clean authorized session mutation required.");
        if(!await BeginAsync(operation,ct))throw new InvalidOperationException("Recovery mutation admission denied.");
        int removed;
        // On any exception before confirmed commit, retain the marker. Conservative denial
        // is intentional even if the local transaction rolled back successfully.
        await using(var tx=await db.Database.BeginTransactionAsync(ct))
        {
            removed=await AccountLifecycleLock.AcquireAsync(db,owner,ct)
                ?await db.RefreshTokens.Where(x=>x.UserId==owner&&x.SessionId==session).ExecuteDeleteAsync(ct):0;
            await tx.CommitAsync(ct);
        }
        // After confirmed Auth commit a completion failure cannot undo the session revocation.
        // Do not falsely claim publication is unblocked. Cancellation is not swallowed.
        var confirmed=await CompleteAsync(operation,ct);
        return new(removed,confirmed);
    }
}
