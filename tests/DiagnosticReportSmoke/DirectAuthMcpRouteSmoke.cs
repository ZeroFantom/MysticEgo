using Api.Auth.Controllers;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Attributes;

internal static class DirectAuthMcpRouteSmoke
{
    // Direct Auth is separate from the five forwarding node roles. These are
    // compiled MVC endpoints and effective metadata, not permission to invoke them.
    private static void Verify(IEnumerable<RouteEndpoint> routes)
    {
        var expected = new Dictionary<string, (Type Controller, long Limit)>(StringComparer.Ordinal)
        {
            ["api/auth/device-actions/mcp"] = (typeof(DeviceActionsController), 8192),
            ["api/auth/mobile-agent/mcp"] = (typeof(MobileAgentController), 4096)
        };
        foreach (var route in routes)
        {
            var path = route.RoutePattern.RawText!.TrimStart('/');
            if (!expected.Remove(path, out var contract))
                throw new InvalidOperationException("Unclassified or duplicate direct Auth MCP route: " + path);
            var metadata = route.Metadata;
            var action = metadata.GetMetadata<ControllerActionDescriptor>();
            if (metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods is not ["POST"] ||
                action is null || action.ControllerTypeInfo.AsType() != contract.Controller || action.MethodInfo.Name != "Mcp")
                throw new InvalidOperationException("Direct Auth MCP route owner or verb drift: " + path);
            var auth = metadata.GetOrderedMetadata<IAuthorizeData>();
            // SkipPermission refers to the custom tool filter, not anonymous
            // access; the controller still explicitly checks the account session.
            if (metadata.GetMetadata<IAllowAnonymous>() is not null || auth.Count != 1 ||
                !string.IsNullOrEmpty(auth[0].Policy) || !string.IsNullOrEmpty(auth[0].Roles) ||
                !string.IsNullOrEmpty(auth[0].AuthenticationSchemes) || metadata.GetMetadata<SkipPermissionAttribute>() is null)
                throw new InvalidOperationException("Direct Auth MCP authorization metadata drift: " + path);
            if (metadata.GetMetadata<IRequestSizeLimitMetadata>()?.MaxRequestBodySize != contract.Limit ||
                metadata.GetMetadata<DisableRateLimitingAttribute>() is not null ||
                metadata.GetMetadata<EnableRateLimitingAttribute>()?.PolicyName != "auth-sensitive" ||
                metadata.GetMetadata<ResponseCacheAttribute>() is not { NoStore: true, Location: ResponseCacheLocation.None })
                throw new InvalidOperationException("Direct Auth MCP bounded/no-store metadata drift: " + path);
        }
        if (expected.Count != 0)
            throw new InvalidOperationException("Missing direct Auth MCP route: " + string.Join(", ", expected.Keys));
    }

    private static void Reject(IEnumerable<RouteEndpoint> routes, string reason)
    {
        try { Verify(routes); }
        catch (InvalidOperationException failure) when (failure.Message.Contains(reason, StringComparison.Ordinal)) { return; }
        throw new InvalidOperationException("Direct Auth MCP contract did not reject synthetic " + reason);
    }

    internal static async Task RunAsync()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            ApplicationName = typeof(DeviceActionsController).Assembly.GetName().Name
        });
        builder.Services.AddControllers().AddApplicationPart(typeof(DeviceActionsController).Assembly);
        await using var app = builder.Build();
        app.MapControllers();
        var routes = ((IEndpointRouteBuilder)app).DataSources.SelectMany(s => s.Endpoints)
            .OfType<RouteEndpoint>().Where(route => route.RoutePattern.RawText?.Split('/')
                .Contains("mcp", StringComparer.OrdinalIgnoreCase) == true).ToArray();
        Verify(routes);
        Reject(routes.Skip(1), "Missing direct Auth MCP route");
        Reject(routes.Append(routes[0]), "Unclassified or duplicate");
        // Negative fixtures preserve the real handler and route, modifying only
        // metadata in memory; no requests are sent or controllers instantiated.
        var target = routes.Single(route => route.RoutePattern.RawText?.TrimStart('/') == "api/auth/device-actions/mcp");
        var handler = target.RequestDelegate ?? throw new InvalidOperationException("Direct Auth MCP endpoint has no handler");
        void RejectMetadata(object drift, string reason)
        {
            var changed = new RouteEndpoint(handler, target.RoutePattern, target.Order,
                new EndpointMetadataCollection(target.Metadata.Append(drift)), target.DisplayName);
            Reject(routes.Select(route => route == target ? changed : route), reason);
        }
        RejectMetadata(new AllowAnonymousAttribute(), "authorization metadata drift");
        RejectMetadata(new HttpMethodMetadata(["GET"]), "route owner or verb drift");
        RejectMetadata(new RequestSizeLimitAttribute(65536), "bounded/no-store metadata drift");
        RejectMetadata(new DisableRateLimitingAttribute(), "bounded/no-store metadata drift");
        RejectMetadata(new EnableRateLimitingAttribute("wrong-policy"), "bounded/no-store metadata drift");
        RejectMetadata(new ResponseCacheAttribute { NoStore = false }, "bounded/no-store metadata drift");
        Console.WriteLine("PASS: direct Auth MVC MCP (2 routes), controller, POST, authorization, body limits, rate policy and no-store metadata; 8 negative fixture mutations rejected");
    }
}
