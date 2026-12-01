using System.Security.Cryptography;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Attributes;
using Models.Autorization.Data;
using Models.Autorization.Security;
using Models.Autorization.Services;

namespace Api.Auth.Controllers;

/// <summary>Experimental account-only external identity linking. Disabled by default.
/// Never issues a login session or accepts a provider identity directly from a request.</summary>
[ApiController, Authorize, SkipPermission, Route("api/auth/external")]
[EnableRateLimiting("external-link")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ExternalAccountsController(AuthDbContext db, IPasswordHasher passwords,
    IConfiguration configuration, ExternalLinkIntents links, ExternalOAuthFlows flows,
    ExternalOAuthCallbacks callbacks) : BaseApiController
{
    private const string Cookie = "__Host-mystic-external-link";
    private const string CallbackPath = "/api/auth/external/telegram/callback";
    public sealed record StartRequest(string Password);
    public sealed record CandidateRequest(string LinkCode);
    public sealed record ConfirmRequest(string LinkCode, string Provider, string Realm, string Subject, string Password);
    public sealed record UnlinkRequest(string Provider, string Realm, string Subject, string Password);

    private static string LinkCookie(string provider) => provider=="telegram"?Cookie:"__Host-mystic-external-"+provider+"-link";
    private static string Realm(ExternalCallbackConfiguration c) => ExternalOAuthFlows.Realm(c.Provider,c.ClientId);

    private ExternalCallbackConfiguration? Provider(string provider)
    {
        if (provider == "telegram") return Telegram();
        if(provider is "google" or "github" or "twitch" or "youtube" or "discord")
        {
            var key="ExternalIdentity:"+(provider switch {"google"=>"Google","github"=>"Github","twitch"=>"Twitch","discord"=>"Discord",_=>"Youtube"})+":";
            var client=configuration[key+"ClientId"];
            var secret=configuration[key+"ClientSecret"];
            if(!configuration.GetValue<bool>(key+"Enabled")||!ExternalOAuthFlows.ValidClient(provider,client)||
               string.IsNullOrWhiteSpace(secret)||secret.Length>1024||secret.Any(char.IsControl)||
               !Uri.TryCreate(configuration[key+"RedirectUri"],UriKind.Absolute,out var callback)||
               callback.Scheme!="https"||callback.UserInfo.Length!=0||callback.Query.Length!=0||callback.Fragment.Length!=0||
               callback.AbsolutePath!="/api/auth/external/"+provider+"/callback")return null;
            return new(provider,client!,callback,secret);
        }
        if (provider != "vk" || !configuration.GetValue<bool>("ExternalIdentity:Vk:Enabled")) return null;
        var id = configuration["ExternalIdentity:Vk:ClientId"];
        if (!ulong.TryParse(id, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var n) ||
            n == 0 || n.ToString(System.Globalization.CultureInfo.InvariantCulture) != id ||
            !Uri.TryCreate(configuration["ExternalIdentity:Vk:RedirectUri"], UriKind.Absolute, out var redirect) ||
            redirect.Scheme != Uri.UriSchemeHttps || redirect.UserInfo.Length != 0 ||
            redirect.AbsolutePath != "/api/auth/external/vk/callback" || redirect.Query.Length != 0 || redirect.Fragment.Length != 0) return null;
        return new("vk", id!, redirect);
    }

    private ExternalCallbackConfiguration? Telegram()
    {
        if (!configuration.GetValue<bool>("ExternalIdentity:Telegram:Enabled")) return null;
        var id = configuration["ExternalIdentity:Telegram:ClientId"];
        var secret = configuration["ExternalIdentity:Telegram:ClientSecret"];
        if (!ulong.TryParse(id, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var number) ||
            number == 0 || number.ToString(System.Globalization.CultureInfo.InvariantCulture) != id ||
            string.IsNullOrWhiteSpace(secret) || secret.Length > 1024 || secret.Any(char.IsControl) ||
            !Uri.TryCreate(configuration["ExternalIdentity:Telegram:RedirectUri"], UriKind.Absolute, out var redirect) ||
            redirect.Scheme != Uri.UriSchemeHttps || redirect.UserInfo.Length != 0 ||
            redirect.AbsolutePath != CallbackPath || redirect.Query.Length != 0 || redirect.Fragment.Length != 0) return null;
        return new("telegram", id!, redirect, secret);
    }

    // Recheck actual Orchestra membership before linking; provider identity grants no role.
    private async Task<bool> GithubAllowed(ExternalCallbackConfiguration config,CancellationToken ct)
    {
        if(User.Identity?.IsAuthenticated!=true||User.HasClaim("token_use","device"))return false;
        var header=Request.Headers.Authorization.ToString();
        if(!System.Net.Http.Headers.AuthenticationHeaderValue.TryParse(header,out var bearer)||
           !string.Equals(bearer.Scheme,"Bearer",StringComparison.OrdinalIgnoreCase)||string.IsNullOrWhiteSpace(bearer.Parameter))return false;
        try
        {
            using var http=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){Timeout=TimeSpan.FromSeconds(5),MaxResponseContentBufferSize=4096};
            using var request=new HttpRequestMessage(HttpMethod.Get,new Uri(config.RedirectUri,"/api/v1/managed/development-team/identity-eligibility"));
            request.Headers.Authorization=bearer;
            using var response=await http.SendAsync(request,ct);
            if(!response.IsSuccessStatusCode)return false;
            using var body=System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
            return body.RootElement.TryGetProperty("allowed",out var allowed)&&allowed.ValueKind==System.Text.Json.JsonValueKind.True;
        }
        catch(Exception e) when(e is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException||e is OperationCanceledException&&!ct.IsCancellationRequested){return false;}
    }

    private async Task<(Guid User, Guid Session)?> Account(CancellationToken ct, string? password = null, bool reauthenticate = false)
    {
        if (User.Identity?.IsAuthenticated != true || User.HasClaim("token_use", "device") ||
            CurrentUserId is not Guid user || user == Guid.Empty ||
            !Guid.TryParse(User.FindFirst("mystic_session")?.Value, out var session) || session == Guid.Empty)
            return null;
        var now = DateTime.UtcNow;
        var hash = await db.RefreshTokens.AsNoTracking()
            .Where(t => t.UserId == user && t.SessionId == session && t.ExpiresAt > now && t.User!.IsActive)
            .Select(t => t.User!.PasswordHash).SingleOrDefaultAsync(ct);
        if (hash is null || reauthenticate && (string.IsNullOrEmpty(password) || password.Length > 512 ||
            !passwords.Verify(password, hash))) return null;
        return (user, session);
    }

    private bool SameOrigin(ExternalCallbackConfiguration config) =>
        Request.Headers.Origin.Count == 1 &&
        string.Equals(Request.Headers.Origin.ToString(), config.RedirectUri.GetLeftPart(UriPartial.Authority), StringComparison.Ordinal);
    // Unlink must remain available if the provider is disabled or its credentials are removed.
    // This is a separate trusted deployment setting, falling back to the configured callback origin.
    private bool ManagementOrigin()
    {
        var configured = configuration["ExternalIdentity:ManagementOrigin"] ??
            configuration["ExternalIdentity:Telegram:RedirectUri"] ?? configuration["ExternalIdentity:Vk:RedirectUri"] ?? configuration["ExternalIdentity:Google:RedirectUri"] ?? configuration["ExternalIdentity:Github:RedirectUri"] ?? configuration["ExternalIdentity:Twitch:RedirectUri"] ?? configuration["ExternalIdentity:Youtube:RedirectUri"] ?? configuration["ExternalIdentity:Discord:RedirectUri"];
        return Uri.TryCreate(configured, UriKind.Absolute, out var uri) &&
            uri.Scheme == Uri.UriSchemeHttps && uri.UserInfo.Length == 0 &&
            Request.Headers.Origin.Count == 1 &&
            string.Equals(Request.Headers.Origin.ToString(), uri.GetLeftPart(UriPartial.Authority), StringComparison.Ordinal);
    }
    private void PrivateResponse()
    {
        Response.Headers.CacheControl = "no-store";
        Response.Headers["Referrer-Policy"] = "no-referrer";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
    }
    private static CookieOptions CookieSettings() => new()
    {
        Secure = true, HttpOnly = true, SameSite = SameSiteMode.Lax, Path = "/",
        IsEssential = true, MaxAge = ExternalLinkIntents.Lifetime
    };
    private static string Binding() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
        .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        PrivateResponse();
        var actor = await Account(ct);
        if (actor is null) return Unauthorized();
        var rows = await db.ExternalIdentities.AsNoTracking().Where(x => x.UserId == actor.Value.User && x.Provider != "phone")
            .Select(x => new { x.Provider, x.Realm, x.Subject, x.LinkedUtc }).ToListAsync(ct);
        var github=Provider("github");
        var githubAllowed=github is not null&&await GithubAllowed(github,ct);
        return Ok(new { telegramLinkEnabled = Telegram() is not null, vkLinkEnabled = Provider("vk") is not null, googleLinkEnabled=Provider("google") is not null, githubLinkEnabled=githubAllowed, twitchLinkEnabled=Provider("twitch") is not null, youtubeLinkEnabled=Provider("youtube") is not null, discordLinkEnabled=Provider("discord") is not null,
            messengerLinks = new[] { "telegram", "vk" }.Select(p => MessengerConfiguration.Read(configuration,p))
                .Where(x => x.HasValue).Select(x => new { provider = x!.Value.Realm.Provider, realm = "bot:" + x.Value.Realm.BotId }).ToArray(), identities = rows });
    }

    [HttpPost("telegram/start"), RequestSizeLimit(4096)]
    public Task<IActionResult> Start(StartRequest input, CancellationToken ct) => StartFor("telegram", input, ct);

    [HttpPost("vk/start"), RequestSizeLimit(4096)]
    public Task<IActionResult> VkStart(StartRequest input, CancellationToken ct) => StartFor("vk", input, ct);

    [HttpPost("google/start"),RequestSizeLimit(4096)]
    public Task<IActionResult> GoogleStart(StartRequest input,CancellationToken ct)=>StartFor("google",input,ct);
    [HttpPost("github/start"),RequestSizeLimit(4096)]
    public Task<IActionResult> GithubStart(StartRequest input,CancellationToken ct)=>StartFor("github",input,ct);

    [HttpPost("twitch/start"),RequestSizeLimit(4096)]
    public Task<IActionResult> TwitchStart(StartRequest input, CancellationToken ct)=>StartFor("twitch",input,ct);
    [HttpPost("youtube/start"),RequestSizeLimit(4096)]
    public Task<IActionResult> YoutubeStart(StartRequest input, CancellationToken ct)=>StartFor("youtube",input,ct);

    [HttpPost("discord/start"),RequestSizeLimit(4096)]
    public Task<IActionResult> DiscordStart(StartRequest input, CancellationToken ct)=>StartFor("discord",input,ct);

    private async Task<IActionResult> StartFor(string provider, StartRequest input, CancellationToken ct)
    {
        PrivateResponse();
        var config = Provider(provider);
        if (config is null) return NotFound();
        if (!SameOrigin(config)) return StatusCode(403);
        if(provider=="github"&&!await GithubAllowed(config,ct))return Forbid();
        var actor = await Account(ct, input.Password, true);
        if (actor is null) return Unauthorized();
        // Bounded maintenance on this authenticated, throttled entry point; scheduled cleanup
        // and account-wide throttling remain rollout gates.
        await links.PurgeExpired(ct);
        var code = await links.Start(actor.Value.User, actor.Value.Session, provider, Realm(config), ct);
        if (code is null) return Conflict();
        var browser = Binding();
        var flow = await flows.Start(actor.Value.User, actor.Value.Session, code, browser,
            provider, config.ClientId, config.RedirectUri, ct);
        if (flow is null) return Conflict();
        var url = provider == "telegram" ? TelegramOAuthExchange.AuthorizationUri(config.ClientId, config.RedirectUri, flow) :
            provider=="vk"?VkIdentityProof.AuthorizationUri(config.ClientId, config.RedirectUri, flow):PersonalOAuthExchange.AuthorizationUri(provider,config.ClientId,config.RedirectUri,flow);
        if (url is null) return Conflict();
        Response.Cookies.Append(LinkCookie(provider), browser, CookieSettings());
        return Ok(new { linkCode = code, authorizationUrl = url.AbsoluteUri, expiresInSeconds = 300 });
    }

    [HttpGet("telegram/callback"), AllowAnonymous]
    public Task<IActionResult> TelegramCallback(CancellationToken ct) => CallbackFor("telegram", ct);

    [HttpGet("vk/callback"), AllowAnonymous]
    public Task<IActionResult> VkCallback(CancellationToken ct) => CallbackFor("vk", ct);

    [HttpGet("google/callback"),AllowAnonymous]
    public Task<IActionResult> GoogleCallback(CancellationToken ct)=>CallbackFor("google",ct);
    [HttpGet("github/callback"),AllowAnonymous]
    public Task<IActionResult> GithubCallback(CancellationToken ct)=>CallbackFor("github",ct);

    [HttpGet("twitch/callback"),AllowAnonymous]
    public Task<IActionResult> TwitchCallback(CancellationToken ct)=>CallbackFor("twitch",ct);
    [HttpGet("youtube/callback"),AllowAnonymous]
    public Task<IActionResult> YoutubeCallback(CancellationToken ct)=>CallbackFor("youtube",ct);

    [HttpGet("discord/callback"),AllowAnonymous]
    public Task<IActionResult> DiscordCallback(CancellationToken ct)=>CallbackFor("discord",ct);

    private async Task<IActionResult> CallbackFor(string provider, CancellationToken ct)
    {
        PrivateResponse();
        var config = Provider(provider);
        if (config is null) return NotFound();
        // Reject repeated parameters, provider denial and absent browser correlation.
        if (Request.Query.ContainsKey("error") || Request.Query["state"].Count != 1 ||
            Request.Query["code"].Count != 1 || provider == "vk" && Request.Query["device_id"].Count != 1 ||
            !Request.Cookies.TryGetValue(LinkCookie(provider), out var browser) ||
            Request.Headers.Cookie.ToString().Split(';', StringSplitOptions.TrimEntries)
                .Count(x => x.StartsWith(LinkCookie(provider) + "=", StringComparison.Ordinal)) != 1)
            return BadRequest();
        var ok = await callbacks.Complete(config, Request.Query["state"].ToString(), browser,
            Request.Query["code"].ToString(), provider == "vk" ? Request.Query["device_id"].ToString() : null, ct);
        if (!ok) return BadRequest();
        Response.Cookies.Delete(LinkCookie(provider), CookieSettings());
        // No code, state, subject, token, HTML script or dynamic redirect in the response.
        return Content("External account verified. Return to the original Mystic Ego account screen to confirm the link.", "text/plain");
    }

    [HttpPost("telegram/candidate"), RequestSizeLimit(4096)]
    public Task<IActionResult> Candidate(CandidateRequest input, CancellationToken ct) => CandidateFor("telegram", input, ct);

    [HttpPost("vk/candidate"), RequestSizeLimit(4096)]
    public Task<IActionResult> VkCandidate(CandidateRequest input, CancellationToken ct) => CandidateFor("vk", input, ct);

    [HttpPost("google/candidate"),RequestSizeLimit(4096)]
    public Task<IActionResult> GoogleCandidate(CandidateRequest input,CancellationToken ct)=>CandidateFor("google",input,ct);
    [HttpPost("github/candidate"),RequestSizeLimit(4096)]
    public Task<IActionResult> GithubCandidate(CandidateRequest input,CancellationToken ct)=>CandidateFor("github",input,ct);

    [HttpPost("twitch/candidate"),RequestSizeLimit(4096)]
    public Task<IActionResult> TwitchCandidate(CandidateRequest input, CancellationToken ct)=>CandidateFor("twitch",input,ct);
    [HttpPost("youtube/candidate"),RequestSizeLimit(4096)]
    public Task<IActionResult> YoutubeCandidate(CandidateRequest input, CancellationToken ct)=>CandidateFor("youtube",input,ct);

    [HttpPost("discord/candidate"),RequestSizeLimit(4096)]
    public Task<IActionResult> DiscordCandidate(CandidateRequest input,CancellationToken ct)=>CandidateFor("discord",input,ct);

    private async Task<IActionResult> CandidateFor(string provider, CandidateRequest input, CancellationToken ct)
    {
        PrivateResponse();
        var config = Provider(provider);
        if (config is null) return NotFound();
        if (!SameOrigin(config)) return StatusCode(403);
        if(provider=="github"&&!await GithubAllowed(config,ct))return Forbid();
        var actor = await Account(ct);
        if (actor is null) return Unauthorized();
        var proof = await links.Candidate(actor.Value.User, actor.Value.Session, input.LinkCode, ct);
        if (proof is null || proof.Provider != provider || proof.Realm != Realm(config))
            return NotFound();
        return Ok(proof);
    }

    [HttpPost("telegram/confirm"), RequestSizeLimit(8192)]
    public Task<IActionResult> Confirm(ConfirmRequest input, CancellationToken ct) => ConfirmFor("telegram", input, ct);

    [HttpPost("vk/confirm"), RequestSizeLimit(8192)]
    public Task<IActionResult> VkConfirm(ConfirmRequest input, CancellationToken ct) => ConfirmFor("vk", input, ct);

    [HttpPost("google/confirm"),RequestSizeLimit(8192)]
    public Task<IActionResult> GoogleConfirm(ConfirmRequest input,CancellationToken ct)=>ConfirmFor("google",input,ct);
    [HttpPost("github/confirm"),RequestSizeLimit(8192)]
    public Task<IActionResult> GithubConfirm(ConfirmRequest input,CancellationToken ct)=>ConfirmFor("github",input,ct);

    [HttpPost("twitch/confirm"),RequestSizeLimit(8192)]
    public Task<IActionResult> TwitchConfirm(ConfirmRequest input, CancellationToken ct)=>ConfirmFor("twitch",input,ct);
    [HttpPost("youtube/confirm"),RequestSizeLimit(8192)]
    public Task<IActionResult> YoutubeConfirm(ConfirmRequest input, CancellationToken ct)=>ConfirmFor("youtube",input,ct);

    [HttpPost("discord/confirm"),RequestSizeLimit(8192)]
    public Task<IActionResult> DiscordConfirm(ConfirmRequest input,CancellationToken ct)=>ConfirmFor("discord",input,ct);

    private async Task<IActionResult> ConfirmFor(string provider, ConfirmRequest input, CancellationToken ct)
    {
        PrivateResponse();
        var config = Provider(provider);
        if (config is null) return NotFound();
        if (!SameOrigin(config)) return StatusCode(403);
        if(provider=="github"&&!await GithubAllowed(config,ct))return Forbid();
        var actor = await Account(ct, input.Password, true);
        if (actor is null) return Unauthorized();
        if (input.Provider != provider || input.Realm != Realm(config))
            return Conflict();
        if(HttpContext.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
            return await guarded.RunAsync(User,async (sp,guard,operation,token)=>
            {
                var result=await new ExternalLinkIntents(sp.GetRequiredService<AuthDbContext>(),TimeProvider.System)
                    .ConfirmGuardedAsync(actor.Value.User,actor.Value.Session,input.LinkCode,
                        new(input.Provider,input.Realm,input.Subject),input.Password,sp.GetRequiredService<IPasswordHasher>(),guard,operation,token);
                return result==ExternalIdentityLinkResult.Unavailable?Conflict():NoContent();
            },ct);
        var result = await links.Confirm(actor.Value.User, actor.Value.Session, input.LinkCode,
            new(input.Provider, input.Realm, input.Subject), ct);
        return result == ExternalIdentityLinkResult.Unavailable ? Conflict() : NoContent();
    }

    [HttpPost("bot/{provider}/start"), RequestSizeLimit(4096)]
    public async Task<IActionResult> BotStart(string provider, StartRequest input, CancellationToken ct)
    {
        PrivateResponse();
        var config=MessengerConfiguration.Read(configuration,provider);
        if(config is null)return NotFound();
        if(!ManagementOrigin())return StatusCode(403);
        var actor=await Account(ct);
        if(actor is null)return Unauthorized();
        await links.PurgeExpired(ct);
        var code=await new MessengerIdentityService(db,TimeProvider.System,passwords)
            .Start(actor.Value.User,actor.Value.Session,config.Value.Realm,input.Password,ct);
        return code is null?Unauthorized():Ok(new { linkCode=code, expiresInSeconds=300 });
    }

    [HttpPost("bot/{provider}/candidate"), RequestSizeLimit(4096)]
    public async Task<IActionResult> BotCandidate(string provider,CandidateRequest input,CancellationToken ct)
    {
        PrivateResponse();
        var config=MessengerConfiguration.Read(configuration,provider);
        if(config is null)return NotFound();
        if(!ManagementOrigin())return StatusCode(403);
        var actor=await Account(ct);
        if(actor is null)return Unauthorized();
        var proof=await new MessengerIdentityService(db,TimeProvider.System,passwords)
            .Candidate(actor.Value.User,actor.Value.Session,config.Value.Realm,input.LinkCode,ct);
        return proof is null?NotFound():Ok(proof);
    }

    [HttpPost("bot/{provider}/confirm"), RequestSizeLimit(8192)]
    public async Task<IActionResult> BotConfirm(string provider,ConfirmRequest input,CancellationToken ct)
    {
        PrivateResponse();
        var config=MessengerConfiguration.Read(configuration,provider);
        if(config is null)return NotFound();
        if(!ManagementOrigin())return StatusCode(403);
        var actor=await Account(ct);
        if(actor is null)return Unauthorized();
        if(HttpContext.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
        {
            if(input.Provider!=config.Value.Realm.Provider||input.Realm!="bot:"+config.Value.Realm.BotId||
                !TelegramIdentityProof.PositiveId(input.Subject))return Conflict();
            return await guarded.RunAsync(User,async (sp,guard,operation,token)=>
            {
                var result=await new ExternalLinkIntents(sp.GetRequiredService<AuthDbContext>(),TimeProvider.System)
                    .ConfirmGuardedAsync(actor.Value.User,actor.Value.Session,input.LinkCode,new(input.Provider,input.Realm,input.Subject),
                        input.Password,sp.GetRequiredService<IPasswordHasher>(),guard,operation,token);
                return result==ExternalIdentityLinkResult.Unavailable?Conflict():NoContent();
            },ct);
        }
        var result=await new MessengerIdentityService(db,TimeProvider.System,passwords)
            .Confirm(actor.Value.User,actor.Value.Session,config.Value.Realm,input.LinkCode,
                new(input.Provider,input.Realm,input.Subject),input.Password,ct);
        return result==ExternalIdentityLinkResult.Unavailable?Conflict():NoContent();
    }

    [HttpPost("unlink"), RequestSizeLimit(8192)]
    public async Task<IActionResult> Unlink(UnlinkRequest input, CancellationToken ct)
    {
        PrivateResponse();
        if (!ManagementOrigin()) return StatusCode(403);
        var actor = await Account(ct);
        if (actor is null) return Unauthorized();
        if(HttpContext.RequestServices.GetService<GuardedAccountMutations>() is { } guarded)
            return await guarded.RunAsync(User,async (sp,guard,operation,token)=>
            {
                var result=await new ExternalIdentityRevocation(sp.GetRequiredService<AuthDbContext>(),sp.GetRequiredService<IPasswordHasher>(),TimeProvider.System)
                    .UnlinkGuardedAsync(actor.Value.User,actor.Value.Session,new(input.Provider,input.Realm,input.Subject),input.Password,guard,operation,token);
                if(result is null)return Conflict();
                ClearLinkCookies();
                return Ok(new {reauthenticate=true,revokedSessions=result.RevokedSessions});
            },ct);
        var result = await new ExternalIdentityRevocation(db, passwords, TimeProvider.System).Unlink(
            actor.Value.User, actor.Value.Session, new(input.Provider, input.Realm, input.Subject), input.Password, ct);
        if (result is null) return Conflict();
        ClearLinkCookies();
        return Ok(new { reauthenticate = true, revokedSessions = result.RevokedSessions });
    }

    private void ClearLinkCookies()
    {
        Response.Cookies.Delete(Cookie, CookieSettings());
        Response.Cookies.Delete(LinkCookie("vk"), CookieSettings());
        Response.Cookies.Delete(LinkCookie("google"), CookieSettings());
        Response.Cookies.Delete(LinkCookie("github"), CookieSettings());
        Response.Cookies.Delete(LinkCookie("twitch"), CookieSettings());
        Response.Cookies.Delete(LinkCookie("youtube"), CookieSettings());
        Response.Cookies.Delete(LinkCookie("discord"), CookieSettings());
    }

    [HttpGet("audit")]
    public async Task<IActionResult> Audit(CancellationToken ct)
    {
        PrivateResponse();
        var actor = await Account(ct);
        if (actor is null) return Unauthorized();
        var events = await db.ExternalIdentityAudits.AsNoTracking()
            .Where(x => x.UserId == actor.Value.User).OrderByDescending(x => x.OccurredUtc)
            .ThenByDescending(x => x.Id).Take(100)
            .Select(x => new { x.Provider, x.Realm, x.Action, x.OccurredUtc, x.RevokedSessions }).ToListAsync(ct);
        return Ok(events);
    }
}
