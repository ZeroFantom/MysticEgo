using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace MysticEgo.Distributed;

/// <summary>Привязывает запрос общей переписки к тому же владельцу, сеансу и bearer,
/// которые прошли проверку в Auth. Действует только в рамках текущего HTTP-запроса.</summary>
internal sealed class PersonalConversationSession(HttpContext context, Uri endpoint, string bearer)
{
    private sealed record Subject(Guid Owner, Guid Session, string? Login, bool Developer);
    private readonly Subject? _initial = Resolve(context.User);

    private static Subject? Resolve(ClaimsPrincipal user)
    {
        if (LiveAccountBoundary.Decide(user, true, false) != LiveAccountBoundary.Decision.Validate ||
            !Guid.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var owner) || owner == Guid.Empty)
            return null;
        var session = Guid.Parse(user.FindFirstValue("mystic_session")!);
        return new(owner, session, user.Identity?.Name, EcosystemHierarchy.IsDeveloper(user));
    }

    internal static AssistantApiException Denied() => new(StatusCodes.Status401Unauthorized, "personal_session_rejected");

    internal void RequireOwner(Guid account)
    {
        var authorization = context.Request.Headers.Authorization;
        if (_initial is null || _initial.Owner != account || _initial != Resolve(context.User) ||
            authorization.Count != 1 || !string.Equals(authorization[0], bearer, StringComparison.Ordinal))
            throw Denied();
    }

    internal async Task Revalidate(Guid account, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        RequireOwner(account);
        using var client = context.RequestServices.GetRequiredService<IHttpClientFactory>().CreateClient("mysticego-live-session");
        var (result, retryAfter) = await LiveAccountSession.CheckWithRetryAfterAsync(client, endpoint, bearer, ct);
        ct.ThrowIfCancellationRequested();
        if (result == LiveSessionResult.Rejected) throw Denied();
        if (result != LiveSessionResult.Active)
        {
            if (retryAfter is { } seconds)
                context.Response.Headers.RetryAfter = seconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
            throw new AssistantApiException(StatusCodes.Status503ServiceUnavailable, "personal_session_unavailable");
        }
        RequireOwner(account);
    }
}
