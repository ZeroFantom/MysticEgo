using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using MysticEgo.Api.Orchestra;
using MysticEgo.Distributed;

internal static class McpRouteSmoke
{
    // Tests the compiled MVC application parts. This does not start the production
    // workers or infer that a registered route is authorized for every host role.
    internal static async Task RunAsync()
    {
        foreach (var orchestra in new[] { false, true })
        {
            var builder = WebApplication.CreateBuilder(new WebApplicationOptions
            {
                ApplicationName = (orchestra ? typeof(CapacityMcpController) : typeof(MobilePcController))
                    .Assembly.GetName().Name
            });
            builder.Services.AddControllers().AddApplicationPart(typeof(MobilePcController).Assembly);
            await using var app = builder.Build();
            app.MapControllers();
            var routes = ((IEndpointRouteBuilder)app).DataSources.SelectMany(s => s.Endpoints)
                .OfType<RouteEndpoint>().Where(route => route.RoutePattern.RawText?.Split('/')
                    .Contains("mcp", StringComparer.OrdinalIgnoreCase) == true).ToArray();
            var expected = new Dictionary<string, string?>(StringComparer.Ordinal)
            {
                ["mcp"] = "operator",
                ["api/v1/mobile-pc/mcp"] = "operator",
                ["api/v1/interface-control/mcp"] = "operator",
                ["api/v1/managed/ui-automation/mcp"] = null
            };
            if (orchestra)
            {
                expected.Add("api/v1/orchestra/capacity/mcp", "operator");
                expected.Add("api/v1/managed/development-workspace/mcp", "operator");
                expected.Add("api/v1/managed/panel-assistant/mcp", "operator");
                expected.Add("api/v1/managed/agents/{id:guid}/mcp", "operator");
            }

            foreach (var route in routes)
            {
                var path = route.RoutePattern.RawText!.TrimStart('/');
                if (!expected.Remove(path, out var policy))
                    throw new InvalidOperationException("Unclassified or duplicate MCP route: " + path);
                var metadata = route.Metadata;
                var auth = metadata.GetOrderedMetadata<IAuthorizeData>();
                if (metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods is not ["POST"] ||
                    metadata.GetMetadata<IAllowAnonymous>() is not null ||
                    auth.Count != 1 || auth[0].Policy != policy ||
                    metadata.GetMetadata<RequireCurrentAccountAttribute>() is null)
                    throw new InvalidOperationException("MCP verb or account policy drift: " + path);
            }
            if (expected.Count != 0)
                throw new InvalidOperationException("Missing MCP routes: " + string.Join(", ", expected.Keys));
            Console.WriteLine($"PASS: {(orchestra ? "Orchestra" : "shared node")} MVC parts, {routes.Length} MCP routes and account policies");
        }
    }
}
