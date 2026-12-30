using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using MysticEgo.Distributed;

internal static class AuthGatewayRouteSmoke
{
    // Compare the actual registered minimal API endpoints, including every
    // expansion of the action loops. No HTTP listener, forwarding or real identity.
    private static Dictionary<(string Verb, string Path), bool> Expected(NodeKind kind)
    {
        var expected = new Dictionary<(string, string), bool>();
        void Add(string verb, bool anonymous, params string[] paths)
        {
            foreach (var path in paths) expected.Add((verb, "/api/auth/" + path), anonymous);
        }
        Add("POST", true, "login", "refresh", "logout", "desktop/approve", "desktop/redeem",
            "qr/start", "qr/cancel", "mobile-agent/enroll", "mobile-agent/poll", "mobile-agent/decide", "mobile-agent/complete");
        Add("GET", true, "credential-policy");
        Add("GET", false, "presentation", "sessions", "sessions/current", "consents", "device-actions",
            "mobile-agent/devices", "mobile-agent/history", "dark-identity", "mfa/status");
        Add("POST", false, "presentation", "sessions/revoke-others", "consents", "device-grants/revoke",
            "device-grants/approve", "qr/inspect", "qr/approve", "device-actions/mcp", "device-actions/decide",
            "device-actions/presence", "device-actions/cancel", "mobile-agent/ticket", "mobile-agent/revoke",
            "mobile-agent/mcp", "dark-identity/begin", "dark-identity/complete", "dark-identity/revoke",
            "dark-identity/presence/begin", "dark-identity/presence/complete", "dark-identity/presence/status",
            "sessions/{id:guid}/revoke");
        if (kind is NodeKind.Orchestra or NodeKind.AuditOrchestra)
        {
            Add("POST", true, "audit/register");
            Add("GET", true, "audit/registration-documents");
        }
        return expected;
    }

    private static RouteEndpoint[] Registered(WebApplication app) => ((IEndpointRouteBuilder)app).DataSources
        .SelectMany(source => source.Endpoints).OfType<RouteEndpoint>().ToArray();

    private static void Verify(NodeKind kind, IEnumerable<RouteEndpoint> routes)
    {
        var expected = Expected(kind);
        foreach (var route in routes)
        {
            var path = "/" + route.RoutePattern.RawText!.TrimStart('/');
            var verbs = route.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods;
            if (verbs is not [string verb] || !expected.Remove((verb, path), out var anonymous))
                throw new InvalidOperationException($"Unclassified or duplicate Auth gateway route on {kind}: {path}");
            var auth = route.Metadata.GetOrderedMetadata<IAuthorizeData>();
            var allowsAnonymous = route.Metadata.GetMetadata<IAllowAnonymous>() is not null;
            if (allowsAnonymous != anonymous || (anonymous ? auth.Count != 0 : auth.Count != 1 ||
                !string.IsNullOrEmpty(auth[0].Policy) || !string.IsNullOrEmpty(auth[0].Roles) || !string.IsNullOrEmpty(auth[0].AuthenticationSchemes)))
                throw new InvalidOperationException($"Auth gateway authorization metadata drift on {kind}: {verb} {path}");
        }
        if (expected.Count != 0)
            throw new InvalidOperationException($"Missing Auth gateway routes on {kind}: " + string.Join(", ", expected.Keys));
    }

    private static void Reject(NodeKind kind, IEnumerable<RouteEndpoint> routes, string reason)
    {
        try { Verify(kind, routes); }
        catch (InvalidOperationException failure) when (failure.Message.Contains(reason, StringComparison.Ordinal)) { return; }
        throw new InvalidOperationException("Auth gateway contract did not reject synthetic " + reason);
    }

    internal static async Task RunAsync()
    {
        NodeKind[] reviewedKinds = [NodeKind.Orchestra, NodeKind.Global, NodeKind.Local, NodeKind.Agent, NodeKind.AuditOrchestra];
        if (!Enum.GetValues<NodeKind>().ToHashSet().SetEquals(reviewedKinds))
            throw new InvalidOperationException("Unclassified Auth gateway host kind");
        foreach (var kind in reviewedKinds)
        {
            var builder = WebApplication.CreateBuilder();
            builder.Services.AddHttpClient();
            builder.Services.AddAuthorization();
            await using var app = builder.Build();
            app.MapAuthGateway(new NodeOptions { Kind = kind, AuthUrl = "https://auth.example.invalid" });
            var routes = Registered(app);
            Verify(kind, routes);
            // Negative fixtures use the same validator and actual endpoint metadata.
            Reject(kind, routes.Skip(1), "Missing Auth gateway routes");
            Reject(kind, routes.Append(routes[0]), "Unclassified or duplicate");
            var target = routes.Single(route => route.RoutePattern.RawText?.TrimStart('/') == "api/auth/device-actions/mcp");
            var handler = target.RequestDelegate ?? throw new InvalidOperationException("MCP endpoint has no handler");
            var changed = new RouteEndpoint(handler, target.RoutePattern, target.Order,
                new EndpointMetadataCollection(target.Metadata.Append(new AllowAnonymousAttribute())), target.DisplayName);
            Reject(kind, routes.Select(route => route == target ? changed : route), "authorization metadata drift");
            var changedVerb = new RouteEndpoint(handler, target.RoutePattern, target.Order,
                new EndpointMetadataCollection(target.Metadata.Append(new HttpMethodMetadata(["GET"]))), target.DisplayName);
            Reject(kind, routes.Select(route => route == target ? changedVerb : route), "Unclassified or duplicate");
            Console.WriteLine($"PASS: {kind} Auth gateway, {routes.Length} minimal routes including two protected MCP paths; missing, duplicate, verb and anonymous drift rejected");
        }
    }
}
