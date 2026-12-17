using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Commands;
using Models.Commands.SignalR;
using Models.Commands.SignalR.Hub;
using MysticEgo.Distributed;

internal static class MobilePcMcpSmoke
{
    internal static async Task RunAsync()
    {
        var owner = Guid.NewGuid();
        var node = new NodeOptions { Kind = NodeKind.Orchestra, AuthUrl = "https://auth.example.invalid" };
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MobilePc:OwnerId"] = owner.ToString("D"),
            ["Node:RequireLiveAccountSession"] = "true"
        }).Build();
        var access = new Access(new NodeAccessPolicy(node));
        var registry = new InMemoryClientRegistry();
        var capabilities = new InMemoryCapabilityStore(registry);
        var commands = new Commands();
        using var auth = new AuthFixture();
        using var services = new ServiceCollection()
            .AddSingleton(node)
            .AddSingleton<IHttpClientFactory>(auth)
            .BuildServiceProvider();

        async Task<Guid> Register(string name, bool online, params string[] ids)
        {
            var id = Guid.NewGuid();
            await registry.RegisterAsync(new ClientRecord
            {
                ClientId = id, ConnectionId = "private-" + name, MachineName = name,
                Online = online, IpAddress = "private-ip", UserIdentifier = "private-user"
            });
            await capabilities.ReplaceAsync(id, ids.Select(command => new CapabilityDto
                { Id = CommandId.FromName(command), Description = "private-description" }).ToArray());
            return id;
        }

        var first = await Register("first", true, "system.health", "mobile.launch.propose", "app.launch");
        var second = await Register("second", true, "integrations.status", "mobile.launch.status");
        var offline = await Register("offline", false, "integrations.status", "mobile.launch.status");
        var other = await Register("private-other", true, "integrations.status", "mobile.launch.status");
        var account = Principal(owner);
        async Task<IActionResult> Request(string? tool = null, object? args = null, ClaimsPrincipal? caller = null)
        {
            var controller = new MobilePcController(node, access, registry, capabilities, commands, config)
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext { User = caller ?? account, RequestServices = services }
                }
            };
            controller.Request.Headers.Authorization = "Bearer fixture.jwt.signature";
            var query = JsonSerializer.SerializeToElement(new
            {
                jsonrpc = "2.0", id = 1, method = tool is null ? "tools/list" : "tools/call",
                @params = new { name = tool, arguments = args ?? new { } }
            });
            var response = await controller.Post(query, default);
            Check(controller.Response.Headers.CacheControl == "no-store", "live responses must not be cached");
            return response;
        }

        async Task Discover(string[] names, params string[] actions)
        {
            var tools = Rpc(await Request()).GetProperty("result").GetProperty("tools").EnumerateArray()
                .ToDictionary(t => t.GetProperty("name").GetString()!);
            Check(tools.Keys.ToHashSet().SetEquals(names), "unexpected tools: " + string.Join(", ", tools.Keys));
            if (actions.Length > 0)
                Check(Strings(tools["pc.diagnose"].GetProperty("inputSchema").GetProperty("properties")
                    .GetProperty("action").GetProperty("enum")).SetEquals(actions), "diagnostic schema must reflect available actions");
        }

        async Task Denied(string tool, object args)
        {
            var before = commands.Calls;
            var error = Rpc(await Request(tool, args)).GetProperty("error");
            Check(error.GetProperty("code").GetInt32() == -32602 && commands.Calls == before,
                tool + " must be denied before dispatch");
        }

        foreach (var kind in new[] { NodeKind.Global, NodeKind.Local, NodeKind.Agent, NodeKind.AuditOrchestra })
        {
            node.Kind = kind;
            Check(await Request() is ForbidResult, "mobile PC discovery is Orchestra-only");
        }
        node.Kind = NodeKind.Orchestra;
        foreach (var caller in new[] { Principal(Guid.NewGuid()), Principal(owner, "device"), Principal(owner, role: "member") })
            Check(await Request(caller: caller) is ForbidResult, "wrong account, device or role must be rejected");
        var invalid = Principal(owner);
        var identity = (ClaimsIdentity)invalid.Identity!;
        identity.AddClaim(new Claim("mystic_session", Guid.NewGuid().ToString("D")));
        Check(await Request(caller: invalid) is ForbidResult, "ambiguous account session must be rejected");
        foreach (var session in identity.FindAll("mystic_session").ToArray()) identity.RemoveClaim(session);
        Check(await Request(caller: invalid) is ForbidResult, "missing account session must be rejected");
        Check(auth.Calls == 0, "unauthorized roles must not reach central Auth");

        await Discover(["pc.list"]);
        Check(Content(await Request("pc.list")).GetArrayLength() == 0 && auth.Calls == 4,
            "no implicit targets, live session checked before and after each request");
        var proposal = new { targetId = first, alias = "music" };
        var status = new { targetId = second, requestId = commands.ProposalId };
        var health = new { targetId = first, action = "system.health" };
        config["MobilePc:AllowedTargets"] = $"{first};{offline}";
        await Discover(["pc.list", "pc.diagnose"], "system.health");
        await Denied("pc.launch.propose", proposal);
        await Denied("pc.diagnose", new { targetId = offline, action = "integrations.status" });
        await Denied("pc.diagnose", new { targetId = other, action = "integrations.status" });
        config["MobilePc:AllowedTargets"] = second.ToString("D");
        await Discover(["pc.list", "pc.diagnose"], "integrations.status");
        await Denied("pc.launch.status", status);
        config["MobilePc:AllowedTargets"] = $"{first};{offline}";
        config["MobilePc:LaunchProposalsEnabled"] = "invalid";
        await Discover(["pc.list", "pc.diagnose"], "system.health");
        config["MobilePc:LaunchProposalsEnabled"] = "true";
        await Discover(["pc.list", "pc.diagnose", "pc.launch.propose"], "system.health");
        await Denied("pc.launch.status", status);
        config["MobilePc:AllowedTargets"] = $"{first};{second};{offline}";
        await Discover(["pc.list", "pc.diagnose", "pc.launch.propose", "pc.launch.status"], "system.health", "integrations.status");
        var rows = Content(await Request("pc.list")).EnumerateArray().ToDictionary(row => row.GetProperty("id").GetGuid());
        Check(rows.Keys.ToHashSet().SetEquals([first, second, offline]), "only allowlisted stations must be visible");
        CheckRow(rows[first], true, true, false, "system.health");
        CheckRow(rows[second], true, false, true, "integrations.status");
        CheckRow(rows[offline], false, false, false);
        await Denied("pc.diagnose", new { targetId = first, action = "integrations.status" });
        await Denied("pc.diagnose", new { targetId = first, action = "app.launch" });
        await Denied("pc.launch.propose", new { targetId = second, alias = "music" });
        await Denied("pc.launch.propose", new { targetId = first, alias = "../music" });
        await Denied("pc.launch.status", new { targetId = first, requestId = commands.ProposalId });

        access.Denied.UnionWith(["system.health", "mobile.launch.propose"]);
        await Discover(["pc.list", "pc.diagnose", "pc.launch.status"], "integrations.status");
        CheckRow(Content(await Request("pc.list")).EnumerateArray().Single(r => r.GetProperty("id").GetGuid() == first),
            true, false, false);
        await Denied("pc.diagnose", health);
        await Denied("pc.launch.propose", proposal);
        access.Denied.Clear();
        access.Denied.Add("mobile.launch.status");
        await Discover(["pc.list", "pc.diagnose", "pc.launch.propose"], "system.health", "integrations.status");
        await Denied("pc.launch.status", status);
        access.Denied.Clear();
        Check(commands.Calls == 0, "discovery, listing and denied calls must be side-effect free");

        var report = Content(await Request("pc.diagnose", health));
        Check(report.GetProperty("targetId").GetGuid() == first &&
              report.GetProperty("data").GetProperty("uptimeMs").GetInt32() == 42 &&
              report.GetProperty("data").EnumerateObject().Count() == 1, "only supported numeric telemetry is returned");
        var integrations = Content(await Request("pc.diagnose", new { targetId = second, action = "integrations.status" }));
        Check(integrations.GetProperty("data").GetProperty("lmStudioApi").GetBoolean() &&
              integrations.GetProperty("data").EnumerateObject().Count() == 1, "only supported boolean telemetry is returned");
        foreach (var (tool, args, targetId, command, argument) in new (string, object, Guid, string, string)[]
        {
            ("pc.launch.propose", proposal, first, "mobile.launch.propose", "music"),
            ("pc.launch.status", status, second, "mobile.launch.status", commands.ProposalId.ToString("D"))
        })
        {
            var item = Content(await Request(tool, args));
            Check(item.GetProperty("id").GetGuid() == commands.ProposalId &&
                  item.GetProperty("state").GetString() == "pending" &&
                  item.EnumerateObject().Select(p => p.Name).ToHashSet().SetEquals(["targetId", "id", "alias", "state", "expires"]),
                "launch response exposes only the filtered proposal");
            Check(commands.Last is { ConfirmedByHuman: false, NamedArgs: null } sent &&
                  sent.CommandId == command && sent.TargetId == targetId && sent.RawArgs == argument,
                "a proposal or status query must never be treated as approval");
        }
        Check(commands.Calls == 4, "exactly one dispatch per accepted call");
        await capabilities.RemoveAsync(first);
        await Denied("pc.diagnose", health);
        await Denied("pc.launch.propose", proposal);
        await registry.UnregisterAsync("private-second");
        await Discover(["pc.list"]);
        await Denied("pc.launch.status", status);

        config["MobilePc:AllowedTargets"] = other.ToString("D");
        var query = new { targetId = other, action = "integrations.status" };
        auth.Status = HttpStatusCode.ServiceUnavailable;
        Check(await Request() is StatusCodeResult { StatusCode: 503 }, "Auth outage blocks discovery");
        auth.Status = HttpStatusCode.Unauthorized;
        Check(await Request("pc.diagnose", query) is StatusCodeResult { StatusCode: 401 } && commands.Calls == 4,
            "a revoked session cannot dispatch");
        auth.Status = HttpStatusCode.NoContent;
        commands.OnDispatch = () => auth.Status = HttpStatusCode.Unauthorized;
        Check(await Request("pc.diagnose", query) is StatusCodeResult { StatusCode: 401 } && commands.Calls == 5,
            "revocation during dispatch discards the result");
        Console.WriteLine("PASS: Orchestra Mobile PC MCP discovery, per-target permissions, filtered results and revocation");
    }

    private static ClaimsPrincipal Principal(Guid id, string kind = "account", string role = "system.developer") =>
        new(new ClaimsIdentity(new Claim[]
        {
            new(ClaimTypes.NameIdentifier, id.ToString("D")), new(ClaimTypes.Name, "owner"),
            new(ClaimTypes.Role, role), new("role_code", role), new("permission", "node.command"), new("token_use", kind),
            new("mystic_session", Guid.NewGuid().ToString("D"))
        }, "mobile-pc-smoke"));

    private static JsonElement Rpc(IActionResult response)
    {
        if (response is not OkObjectResult ok) throw new InvalidOperationException("Expected a JSON-RPC response");
        var json = JsonSerializer.SerializeToElement(ok.Value, JsonSerializerOptions.Web);
        Check(!json.GetRawText().Contains("private-", StringComparison.Ordinal), "private station or command data leaked");
        return json;
    }

    private static JsonElement Content(IActionResult response) =>
        JsonSerializer.Deserialize<JsonElement>(Rpc(response).GetProperty("result").GetProperty("content")[0].GetProperty("text").GetString()!);

    private static HashSet<string> Strings(JsonElement array) => array.EnumerateArray().Select(e => e.GetString()!).ToHashSet();

    private static void CheckRow(JsonElement row, bool online, bool propose, bool status, params string[] actions) =>
        Check(row.GetProperty("online").GetBoolean() == online && row.GetProperty("canPropose").GetBoolean() == propose &&
              row.GetProperty("canReadStatus").GetBoolean() == status && Strings(row.GetProperty("actions")).SetEquals(actions),
            "station metadata must match its own available commands");

    private static void Check(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException("Mobile PC MCP: " + message);
    }

    private sealed class Access(INodeAccessPolicy policy) : INodeAccessPolicy
    {
        public readonly HashSet<string> Denied = [];
        public bool Operator(ClaimsPrincipal caller) => policy.Operator(caller);
        public bool Admin(ClaimsPrincipal caller) => policy.Admin(caller);
        public bool CanCommand(ClaimsPrincipal caller) => policy.CanCommand(caller);
        public bool Peer(ClaimsPrincipal caller) => policy.Peer(caller);
        public bool SensitiveAllowed(ClaimsPrincipal caller, string id, bool confirmed) =>
            !Denied.Contains(id) && policy.SensitiveAllowed(caller, id, confirmed);
    }

    private sealed class Commands : INodeCommandService
    {
        public Guid ProposalId { get; } = Guid.NewGuid();
        public int Calls { get; private set; }
        public CommandRequest? Last { get; private set; }
        public Action? OnDispatch { get; set; }
        public Task<object> Bulk(BulkCommandRequest command, string? actor, CancellationToken ct) =>
            throw new InvalidOperationException("Bulk dispatch is not allowed");

        public Task<object> Dispatch(CommandRequest command, string? actor, CancellationToken ct)
        {
            Calls++;
            Last = command;
            Check(actor == "owner" && ct.CanBeCanceled, "dispatch requires caller identity and a cancellation token");
            object output = command.CommandId switch
            {
                "system.health" => new { uptimeMs = 42, agentThreads = -1, host = "private-name" },
                "integrations.status" => new { lmStudioApi = true, nvidia = 1, key = "private-key" },
                "mobile.launch.propose" or "mobile.launch.status" => new
                {
                    id = ProposalId, alias = "music", state = "pending", expires = DateTimeOffset.UtcNow.AddMinutes(1),
                    path = "private-path", proof = "private-proof"
                },
                _ => throw new InvalidOperationException("Unexpected dispatch: " + command.CommandId)
            };
            OnDispatch?.Invoke();
            return Task.FromResult<object>(CommandExecutionResult.Ok(Guid.NewGuid(), CommandId.FromName(command.CommandId),
                "private-output", TimeSpan.Zero, output));
        }
    }

    private sealed class AuthFixture : HttpMessageHandler, IHttpClientFactory
    {
        public int Calls { get; private set; }
        public HttpStatusCode Status { get; set; } = HttpStatusCode.NoContent;
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Check(request.RequestUri?.AbsoluteUri == "https://auth.example.invalid/api/auth/sessions/validate" &&
                  request.Headers.Authorization?.Parameter == "fixture.jwt.signature", "unexpected live Auth request");
            Calls++;
            return Task.FromResult(new HttpResponseMessage(Status));
        }
    }
}
