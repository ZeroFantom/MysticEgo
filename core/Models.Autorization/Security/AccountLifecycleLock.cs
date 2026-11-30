using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;

namespace Models.Autorization.Security;

/// <summary>Acquire the account row before reading mutable credentials, factors or sessions.
/// PostgreSQL serializes writers on this row; SQLite serializes database writers.
/// The caller owns the transaction and must commit before returning a credential.</summary>
public static class AccountLifecycleLock
{
    public static async Task<bool> AcquireAsync(AuthDbContext db,Guid owner,CancellationToken ct)
    {
        if(db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Account lifecycle lock requires an explicit transaction");
        if(owner==Guid.Empty)return false;
        // No credential changes. Updating a non-key column to itself takes a row write lock.
        return await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE users SET "IsActive"="IsActive" WHERE "Id"={owner}
            """,ct)==1;
    }
}
