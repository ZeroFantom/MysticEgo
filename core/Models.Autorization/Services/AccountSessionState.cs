using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Extensions;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Authoritative account-session check, after cryptographic bearer validation.
/// Does not accept a caller-supplied user/session ID or a device/legacy token.
/// Only Auth accesses its database; remote services must use Auth's authenticated API.
/// </summary>
public static class AccountSessionState
{
    public static async Task<bool> IsActiveAsync(AuthDbContext db, ClaimsPrincipal principal,
        DateTime nowUtc, CancellationToken ct)
    {
        if(principal.Identity?.IsAuthenticated!=true||principal.HasClaim("token_use","device")||
           principal.GetUserId() is not Guid userId||userId==Guid.Empty)
            return false;
        var kinds=principal.FindAll("token_use").ToArray();
        if(kinds.Length>1||kinds.Any(x=>x.Value!="account"))return false;
        var sessions=principal.FindAll("mystic_session").ToArray();
        if(sessions.Length!=1||!Guid.TryParse(sessions[0].Value,out var sid)||sid==Guid.Empty)
            return false;
        return await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking()).AnyAsync(t=>t.UserId==userId&&t.SessionId==sid&&
            t.ExpiresAt>nowUtc&&t.User!.IsActive,ct);
    }
}
