using System.Net;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Models.Commands.Mcp;
using MysticEgo.Api.Orchestra;
using MysticEgo.Distributed;

internal static class CapacityMcpReadSmoke
{
    internal static async Task RunAsync()
    {
        var owner = Guid.NewGuid();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["DevelopmentTeam:OwnerId"] = owner.ToString("D"),
            ["Node:RequireLiveAccountSession"] = "true"
        }).Build();
        var node = new NodeOptions { AuthUrl = "https://auth.example.invalid" };
        var monitor = new CapacityMonitor(null!, null!, null!, null!, node, config, NullLogger<CapacityMonitor>.Instance);
        var reserve = new CapacityReserve(monitor, null!, config, null!);
        var team = new DevelopmentTeam(null!, config);
        using var auth = new AuthFixture();
        using var services = new ServiceCollection()
            .AddSingleton(node)
            .AddSingleton<IHttpClientFactory>(auth)
            .BuildServiceProvider();

        ClaimsPrincipal Principal(Guid id, string kind = "account", bool isDeveloper = true, bool session = true)
        {
            var claims = new List<Claim>
            {
                new(ClaimTypes.NameIdentifier, id.ToString("D")),
                new(ClaimTypes.Role, isDeveloper ? "system.developer" : "member"),
                new("token_use", kind)
            };
            if (session) claims.Add(new Claim("mystic_session", Guid.NewGuid().ToString("D")));
            return new ClaimsPrincipal(new ClaimsIdentity(claims, "mcp-smoke"));
        }

        async Task<IActionResult> Request(ClaimsPrincipal caller, string method, string? tool = null)
        {
            var controller = new CapacityMcpController(new ListDispatcher(), monitor, reserve, team, config)
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext { User = caller, RequestServices = services }
                }
            };
            controller.Request.Headers.Authorization = "Bearer fixture.jwt.signature";
            var result = await controller.Post(new JsonRpcRequest
            {
                Id = JsonSerializer.SerializeToElement(1),
                Method = method,
                Params = tool is null ? null : JsonSerializer.SerializeToElement(new { name = tool })
            }, default);
            if (result is OkObjectResult or StatusCodeResult)
                Check(controller.Response.Headers.CacheControl == "no-store", "live responses must not be cached");
            return result;
        }

        var account = Principal(owner);
        auth.Reset(HttpStatusCode.NoContent);
        var list = Payload<McpListToolsResult>(await Request(account, "tools/list"));
        Check(list.Tools.Select(tool => tool.Name).SequenceEqual(["capacity.status", "capacity.reserve_plan"]) &&
              list.Tools.All(tool => tool.Annotations.ReadOnlyHint == true), "list is restricted to the two read operations");
        var plan = Payload<McpCallToolResult>(await Request(account, "tools/call", "capacity.reserve_plan"));
        using (var json = JsonDocument.Parse(plan.Content.Single().Text!))
        {
            Check(!plan.IsError && json.RootElement.EnumerateObject().Select(field => field.Name).ToHashSet().SetEquals(
                ["configured", "requiresConfirmation", "mode", "eligible", "reason"]), "reserve plan is a minimal projection");
            Check(!json.RootElement.GetProperty("configured").GetBoolean() &&
                !json.RootElement.GetProperty("eligible").GetBoolean() &&
                json.RootElement.GetProperty("requiresConfirmation").GetBoolean(), "no standby is eligible on an unconfigured host");
        }
        Check(auth.Calls == 4, "live Auth checked before and after each read");
        Check(Payload<McpCallToolResult>(await Request(account, "tools/call", "capacity.reserve_start")).IsError,
            "a mutating call is refused");

        auth.Reset(HttpStatusCode.NoContent);
        foreach (var caller in new[] { Principal(Guid.NewGuid()), Principal(owner, "device"), Principal(owner, isDeveloper: false) })
            Check(await Request(caller, "tools/call", "capacity.reserve_plan") is ForbidResult, "wrong account, device or role is refused");
        Check(auth.Calls == 0, "unauthorized roles do not call central Auth");
        Check(await Request(Principal(owner, session: false), "tools/list") is UnauthorizedResult, "legacy token is rejected in strict mode");

        auth.Reset(HttpStatusCode.NoContent, HttpStatusCode.Unauthorized);
        Check(await Request(account, "tools/call", "capacity.reserve_plan") is StatusCodeResult { StatusCode: 401 } &&
              auth.Calls == 2, "revocation before response discards the plan");
        auth.Reset(HttpStatusCode.ServiceUnavailable);
        Check(await Request(account, "tools/list") is StatusCodeResult { StatusCode: 503 } &&
              auth.Calls == 1, "an Auth outage blocks tool discovery");
        async Task<IActionResult> PanelCatalog(ClaimsPrincipal caller)
        {
            var panel = new PanelAssistant(team, null!, null!, config, auth, null!)
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext { User = caller, RequestServices = services }
                }
            };
            panel.Request.Headers.Authorization = "Bearer fixture.jwt.signature";
            return await panel.Mcp(new JsonObject { ["id"] = 1, ["method"] = "tools/list", ["jsonrpc"] = "2.0" }, default);
        }
        auth.Reset(HttpStatusCode.NoContent);
        Check(await PanelCatalog(Principal(owner, session: false)) is UnauthorizedResult && auth.Calls == 0,
            "a legacy token cannot read the panel catalog in strict mode");
        Check(await PanelCatalog(account) is OkObjectResult && auth.Calls == 2, "panel catalog checks the live account twice");
        auth.Reset(HttpStatusCode.NoContent, HttpStatusCode.Unauthorized);
        Check(await PanelCatalog(account) is StatusCodeResult { StatusCode: 401 } && auth.Calls == 2,
            "panel catalog is suppressed after account revocation");
        auth.Reset(HttpStatusCode.ServiceUnavailable);
        Check(await PanelCatalog(account) is StatusCodeResult { StatusCode: 503 } && auth.Calls == 1,
            "panel catalog fails closed on Auth errors");
        Console.WriteLine("PASS: panel assistant MCP session renewal, revocation and Auth failure");
        Console.WriteLine("PASS: Orchestra capacity MCP read allowlist, owner isolation, live session revocation and Auth failure");
    }

    private static T Payload<T>(IActionResult response)
    {
        if (response is OkObjectResult { Value: JsonRpcResponse { Result: T result } }) return result;
        throw new InvalidOperationException("Unexpected MCP payload.");
    }

    private static void Check(bool condition, string conditionName)
    {
        if (!condition) throw new InvalidOperationException(conditionName);
    }

    private sealed class ListDispatcher : IMcpDispatcher
    {
        public Task<JsonRpcResponse> DispatchAsync(JsonRpcRequest request, CancellationToken ct = default) =>
            Task.FromResult(new JsonRpcResponse
            {
                Id = request.Id,
                Result = new McpListToolsResult { Tools = [new McpToolDescriptor { Name = "unrelated.fixture" }] }
            });
    }

    private sealed class AuthFixture : HttpMessageHandler, IHttpClientFactory
    {
        private HttpStatusCode status, final;
        internal int Calls { get; private set; }

        internal void Reset(HttpStatusCode response, HttpStatusCode? after = null)
        {
            Calls = 0;
            status = response;
            final = after ?? response;
        }

        public HttpClient CreateClient(string name)
        {
            Check(name == "mysticego-live-session", "unexpected Auth HTTP client");
            return new HttpClient(this, disposeHandler: false);
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Check(request.RequestUri?.AbsoluteUri == "https://auth.example.invalid/api/auth/sessions/validate" &&
                request.Method == HttpMethod.Get && request.Headers.Authorization?.Parameter == "fixture.jwt.signature",
                "unexpected live Auth request");
            return Task.FromResult(new HttpResponseMessage(++Calls % 2 == 1 ? status : final));
        }
    }
}
