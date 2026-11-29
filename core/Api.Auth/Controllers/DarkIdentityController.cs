using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Attributes;
using Models.Autorization.Data;
using Models.Autorization.Services;

namespace Api.Auth.Controllers;

[ApiController,Authorize,SkipPermission,Route("api/auth/dark-identity")]
[EnableRateLimiting("auth-sensitive"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class DarkIdentityController(AuthDbContext db,DarkIdentityRegistry registry):BaseApiController
{
    // Deliberately read-only: candidate possession is not trusted identity authority.
    [HttpGet]
    public async Task<IActionResult> Status(CancellationToken ct)
    {
        if(CurrentUserId is not Guid owner||!Guid.TryParse(User.FindFirst("mystic_session")?.Value,out var session)||User.HasClaim("token_use","device")||
           !await db.RefreshTokens.AsNoTracking().AnyAsync(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>DateTime.UtcNow&&x.User!.IsActive,ct))return Unauthorized();
        return Ok(new {enrollmentEnabled=false,loginEnabled=false,recoveryEnabled=false,authorityEnabled=false,keys=await registry.List(owner,ct)});
    }
}
