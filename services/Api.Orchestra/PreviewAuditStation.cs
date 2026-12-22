using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Models.Commands;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra;

// The lab has a single public HTTPS origin. Auth stays on the loopback TLS
// listener. Production CloudDesk already routes the token POST separately.
[ApiController]
internal sealed class PreviewAuditStationController(ManagedNetwork network, IHttpClientFactory factory) : ControllerBase
{
    private const string Client = "preview-audit-station";
    private const string Auth = "https://127.0.0.1:5443";
    private const string ExchangePath = "/api/identities/token";

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    private sealed record Credential(Guid IdentityId, string Secret);
    private sealed record Token(Guid IdentityId, string Kind, string AccessToken, DateTimeOffset ExpiresAt);

    internal static void Configure(WebApplicationBuilder builder, NodeOptions options)
    {
        if (options.AuthUrl != Auth || options.PublicUrl != options.BrowserAuthUrl ||
            !Uri.TryCreate(options.PublicUrl, UriKind.Absolute, out var origin) || origin.Scheme != "https" ||
            !builder.Configuration.GetValue<bool>("Node:RequireLiveDeviceValidation") ||
            !builder.Configuration.GetValue<bool>("Node:RequireLiveAccountSession") ||
            !builder.Configuration.GetValue<bool>("Managed:RequireLiveDeviceValidation"))
            throw new InvalidOperationException("The lab station exchange requires private Auth and live validation.");
        // An internal controller is absent from normal MVC discovery. Only the
        // explicitly enabled preview adds it to the application parts.
        builder.Services.AddControllers().ConfigureApplicationPartManager(parts =>
            parts.FeatureProviders.Add(new PreviewFeature()));
        builder.Services.AddHttpClient(Client, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(8);
            client.MaxResponseContentBufferSize = 16384;
        }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
            { AllowAutoRedirect = false, UseCookies = false, UseProxy = false }).RemoveAllLoggers();
    }

    private sealed class PreviewFeature : IApplicationFeatureProvider<ControllerFeature>
    {
        public void PopulateFeature(IEnumerable<ApplicationPart> parts, ControllerFeature feature) =>
            feature.Controllers.Add(typeof(PreviewAuditStationController).GetTypeInfo());
    }

    [HttpPost(ExchangePath), AllowAnonymous, SkipTool, RequestSizeLimit(4096)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IResult> Exchange(CancellationToken ct)
    {
        if (HttpContext.Connection.RemoteIpAddress is not { } address || !IPAddress.IsLoopback(address) ||
            Request.Headers.ContainsKey("Origin") || Request.Headers.ContainsKey("Cookie") ||
            Request.Headers.ContainsKey("Authorization") || Request.QueryString.HasValue)
            return Results.BadRequest();
        if (!Request.HasJsonContentType()) return Results.StatusCode(415);
        if (Request.ContentLength > 4096) return Results.StatusCode(413);
        Credential? credential;
        try { credential = await Request.ReadFromJsonAsync<Credential>(ct); }
        catch (JsonException) { return Results.BadRequest(); }
        if (credential is not { Secret.Length: > 0 and <= 512 } || credential.IdentityId == Guid.Empty)
            return Results.Unauthorized();

        // Auth remains the sole credential verifier and issuer. No user-supplied
        // host, request headers, paths or additional fields cross this boundary.
        using var client = factory.CreateClient(Client);
        try
        {
            using var response = await client.PostAsJsonAsync(Auth + ExchangePath, credential, ct);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return Results.Unauthorized();
            if (response.StatusCode == HttpStatusCode.TooManyRequests) return Results.StatusCode(429);
            if (response.StatusCode != HttpStatusCode.OK) return Results.StatusCode(503);
            var token = await response.Content.ReadFromJsonAsync<Token>(ct);
            if (token is not { Kind: "audit", AccessToken.Length: > 0 } ||
                token.IdentityId != credential.IdentityId || token.ExpiresAt <= DateTimeOffset.UtcNow)
                return Results.Unauthorized();
            var nodes = network.Nodes();
            var station = nodes.FirstOrDefault(x => x.Id == credential.IdentityId);
            if (station is not { Kind: "audit", Enabled: true, OwnerId: not null } ||
                !network.HasActiveRegistration(station, nodes)) return Results.Unauthorized();
            return Results.Json(token);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or IOException ||
                                   ex is OperationCanceledException && !ct.IsCancellationRequested)
        {
            return Results.StatusCode(503);
        }
    }
}
