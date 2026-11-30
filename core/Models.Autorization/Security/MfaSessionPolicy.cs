using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Security;

/// <summary>Auth-only policy: an account with any factor history cannot downgrade to
/// password-only. Retired factors require a separate approved recovery ceremony.
/// No factor ID from a caller or JWT is accepted as evidence.</summary>
public static class MfaSessionPolicy
{
    public static Task<bool> HasFactorHistoryAsync(AuthDbContext db,Guid owner,CancellationToken ct)
        =>db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==owner,ct);

    public static async Task<bool> AllowsAsync(AuthDbContext db,Guid owner,Guid? verifiedFactor,CancellationToken ct)
    {
        if(owner==Guid.Empty)return false;
        var factor=await db.Set<AccountTotpFactor>().AsNoTracking()
            .SingleOrDefaultAsync(x=>x.UserId==owner,ct);
        return factor is null?verifiedFactor is null:
            factor.Enabled&&verifiedFactor.HasValue&&verifiedFactor.Value==factor.FactorId;
    }

    // Translate the assurance predicate as part of the live session query, not from stale claims.
    public static IQueryable<RefreshToken> Assured(AuthDbContext db,IQueryable<RefreshToken> sessions)
        =>sessions.Where(t=>
            (!t.MfaFactorId.HasValue&&!db.Set<AccountTotpFactor>().Any(f=>f.UserId==t.UserId))||
            (t.MfaFactorId.HasValue&&db.Set<AccountTotpFactor>().Any(f=>f.UserId==t.UserId&&f.Enabled&&f.FactorId==t.MfaFactorId)));
}
