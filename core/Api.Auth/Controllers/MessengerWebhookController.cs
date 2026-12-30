using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Models.Autorization.Attributes;
using Models.Autorization.Services;

namespace Api.Auth.Controllers;

/// <summary>Disabled-by-default callback ingress; cannot run simultaneously with polling for the same bot.</summary>
[ApiController, AllowAnonymous, SkipPermission, Route("api/auth/messenger/webhook")]
[EnableRateLimiting("messenger-webhook")]
[ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class MessengerWebhookController(IConfiguration configuration,MessengerDispatch dispatch) : ControllerBase
{
    [HttpPost("telegram"), RequestSizeLimit(65536)]
    public async Task<IActionResult> Telegram([FromBody] JsonElement update,CancellationToken ct)
    {
        var config=MessengerConfiguration.Read(configuration,"telegram");
        if(config is null||config.Value.Secret is not { } secret)return NotFound();
        var header=Request.Headers["X-Telegram-Bot-Api-Secret-Token"];
        if(header.Count!=1||!MessengerWebhookProof.SecretMatches(secret,header.ToString()))return Unauthorized();
        if(MessengerWebhookProof.TelegramUpdate(config.Value.Realm,secret,header.ToString(),update) is { } verified)
            await dispatch.Process(verified,ct);
        return Ok();
    }
    [HttpPost("vk"), RequestSizeLimit(65536)]
    public async Task<IActionResult> Vk([FromBody] JsonElement update,CancellationToken ct)
    {
        var config=MessengerConfiguration.Read(configuration,"vk");
        if(config is null||config.Value.Secret is not { } secret)return NotFound();
        var verified=MessengerWebhookProof.VkUpdate(config.Value.Realm,secret,update);
        if(verified is null)return Unauthorized();
        if(update.TryGetProperty("type",out var kind)&&kind.ValueKind==JsonValueKind.String&&kind.GetString()=="confirmation")
        {
            var confirmation=configuration["Messenger:Vk:Confirmation"];
            return string.IsNullOrEmpty(confirmation)||confirmation.Length>256||confirmation.Any(char.IsControl)
                ?NotFound():Content(confirmation,"text/plain");
        }
        await dispatch.Process(verified,ct);return Content("ok","text/plain");
    }
}
