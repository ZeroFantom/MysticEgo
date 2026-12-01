using System.Net.Http.Headers;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Configuration;
using Models.Autorization.Attributes;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Security;

namespace Api.Auth.Controllers;

/// <summary>Opt-in validation of the presented device bearer only; no arbitrary identity
/// lookup or resource permission. Disabled until distributed acceptance.</summary>
[ApiController, Authorize, SkipPermission]
[Route("api/auth/devices")]
public sealed class DeviceValidationController(AuthDbContext db,JwtOptions jwt,IConfiguration config):ControllerBase
{
    [HttpGet("validate/{identity:guid}/{kind}")]
    [EnableRateLimiting("auth-sensitive")]
    [ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
    [Models.Commands.SkipTool]
    public async Task<IActionResult> ValidateCurrent(Guid identity,string kind,CancellationToken ct)
    {
        Response.Headers.CacheControl="no-store";
        if(!config.GetValue<bool>("Authorization:EnableLiveDeviceValidation"))return StatusCode(503);
        var headers=Request.Headers.Authorization;
        if(headers.Count!=1||!AuthenticationHeaderValue.TryParse(headers[0],out var header)||
            !header.Scheme.Equals("Bearer",StringComparison.OrdinalIgnoreCase)||string.IsNullOrEmpty(header.Parameter))
            return Unauthorized();
        var trust=new JwtOptions{Issuer=jwt.Issuer,Audience=jwt.Audience,PublicKeyPath=jwt.PublicKeyPath,
            EnableKeyRing=jwt.EnableKeyRing,AdditionalPublicKeyPaths=jwt.AdditionalPublicKeyPaths,
            ClockSkewSeconds=jwt.ClockSkewSeconds};
        return await DeviceTokenState.IsActiveAsync(db,trust,header.Parameter,identity,kind,ct)
            ?NoContent():Unauthorized();
    }
}
