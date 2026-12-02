using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Extensions;
using Models.Autorization.Services;

namespace Api.Auth;

/// <summary>Read-only own-account MFA state. No enrollment, reset, secret or factor identifier.</summary>
public static class MfaStatusApi
{
    public static void Map(WebApplication app)
    {
        app.MapGet("/api/auth/mfa/status",async (HttpContext context,AuthDbContext db,CancellationToken ct)=>
        {
            context.Response.Headers.CacheControl="no-store";
            if(context.User.HasClaim("token_use","device")||context.User.HasClaim("token_use","service")||
               context.User.GetUserId() is not Guid owner||
               !await AccountSessionState.IsActiveAsync(db,context.User,DateTime.UtcNow,ct))
                return (IResult)Results.Unauthorized();
            var factor=await db.Set<AccountTotpFactor>().AsNoTracking()
                .Where(x=>x.UserId==owner).Select(x=>new{x.Enabled}).SingleOrDefaultAsync(ct);
            return Results.Ok(new{state=factor is null?"not-enrolled":factor.Enabled?"active":"recovery-required",
                enrollmentAvailable=false});
        }).RequireAuthorization().RequireRateLimiting("auth-sensitive");
    }
}
