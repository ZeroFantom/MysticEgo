using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Models.Commands;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Models.Commands.Mcp;
using MysticEgo.Api.Orchestra;
using MysticEgo.Api.Orchestra.Controllers;
using MysticEgo.Deployment;
using MysticEgo.Distributed;

internal static class ManagedAgentStatusSmoke
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = new(2026, 12, 30, 23, 59, 30, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class AuthProbe : HttpMessageHandler, IHttpClientFactory
    {
        public int Calls;
        public Action? BeforeFinal;
        public HttpStatusCode Final = HttpStatusCode.NoContent;
        public HttpClient CreateClient(string name) => name == "mysticego-live-session" ? new(this, false) : throw new Exception("Unexpected Auth client");
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if (request.RequestUri?.AbsoluteUri != "https://auth.example.invalid/api/auth/sessions/validate" ||
                request.Headers.Authorization?.Parameter != "fixture.account" || request.Content is not null)
                throw new Exception("Unexpected Auth request");
            var final = Interlocked.Increment(ref Calls) == 2;
            if (final) BeforeFinal?.Invoke();
            return Task.FromResult(new HttpResponseMessage(final ? Final : HttpStatusCode.NoContent));
        }
    }

    // Limit discovery to this contract so a new action on the same controller must be classified.
    private sealed class StatusControllerPart : ApplicationPart, IApplicationPartTypeProvider
    {
        public override string Name => nameof(ManagedAgentStatusController);
        public IEnumerable<System.Reflection.TypeInfo> Types =>
            [System.Reflection.IntrospectionExtensions.GetTypeInfo(typeof(ManagedAgentStatusController))];
    }

    private static async Task CheckRegisteredRoutesAsync(string tool)
    {
        var builder = WebApplication.CreateBuilder();
        builder.Services.AddControllers().ConfigureApplicationPartManager(parts =>
        {
            parts.ApplicationParts.Clear();
            parts.ApplicationParts.Add(new StatusControllerPart());
        });
        await using var app = builder.Build();
        app.MapControllers();
        var routes = ((IEndpointRouteBuilder)app).DataSources.SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>().ToArray();
        const string prefix = "api/v1/managed/agents/{id:guid}/";
        var expected = new HashSet<(string?, string)> { (prefix + "status", "GET"), (prefix + "mcp", "POST") };
        foreach (var route in routes)
        {
            var methods = route.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods;
            if (methods?.Count != 1 || !expected.Remove((route.RoutePattern.RawText, methods[0])))
                throw new Exception($"Unclassified Agent endpoint: {route.DisplayName}");
            if (route.Metadata.GetMetadata<IAllowAnonymous>() is not null ||
                !route.Metadata.GetOrderedMetadata<IAuthorizeData>().Any(data => data.Policy == "operator") ||
                route.Metadata.GetMetadata<RequireCurrentAccountAttribute>() is null)
                throw new Exception($"Missing account boundary: {route.DisplayName}");
            if (methods[0] == "GET" && route.Metadata.GetMetadata<ApiCapabilityAttribute>()?.Id != tool)
                throw new Exception("Registered REST capability differs from MCP tools/list");
        }
        if (expected.Count != 0) throw new Exception("Managed Agent endpoint missing from MVC routing");
    }

    internal static async Task RunAsync()
    {
        static void Check(bool value, string reason) { if (!value) throw new Exception(reason); }
        var dir = Directory.CreateTempSubdirectory("mystic-presence-");
        try
        {
            var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            var config = new ConfigurationBuilder().Build();
            var options = new NodeOptions { DataPath = Path.Combine(dir.FullName, "node.db"), AuthUrl = "https://auth.example.invalid" };
            var state = new NodeState(options);
            var clock = new Clock();
            using var stations = new StationRegistry(config, options, null!, clock);
            var network = new ManagedNetwork(state, config, null!, stations);
            var team = new DevelopmentTeam(state, config);
            var owner = Guid.NewGuid();
            var member = Guid.NewGuid();
            var global = new ManagedNode(Guid.NewGuid(),"global","Организация",Guid.Empty,owner,null,null,"","native",true);
            var local = new ManagedNode(Guid.NewGuid(),"local","Клуб",global.Id,null,null,null,"","native",true);
            var agent = new ManagedNode(Guid.NewGuid(),"agent","ПК",local.Id,null,null,null,"","native",true);
            var second = local with { Id = Guid.NewGuid(), Name = "Клуб 2" };
            var home = agent with { Id = Guid.NewGuid(), Kind = "audit", OwnerId = Guid.NewGuid(), Name = "private-home" };
            var index = Path.Combine(dir.CreateSubdirectory("managed").FullName, "nodes.json");
            void Save(bool enabled = true, bool site = true, bool organization = true, bool moved = false, bool grant = true) =>
                File.WriteAllText(index,JsonSerializer.Serialize(new[]{global with { Enabled=organization, Members=grant?[member]:[] },
                    local with { Enabled=site }, second, home, agent with {Enabled=enabled, ParentId=moved?second.Id:local.Id,
                        OwnerLogin="private-login", Description="private-description", Machine=new string('a',64),
                        PublicUrl="https://invalid.example/private-path" }},json));
            Save();
            File.WriteAllText(Path.Combine(dir.FullName, "stations.json"),
                JsonSerializer.Serialize(new[]{global,local,second,agent,home}.Select(n => new Station(n.Id,n.Name,[n.Kind],true)),json));
            using var auth = new AuthProbe();
            using var services = new ServiceCollection().AddSingleton(options).AddSingleton<IHttpClientFactory>(auth).BuildServiceProvider();
            var strict = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
                ["Node:RequireLiveAccountSession"] = "true"
            }).Build();
            ManagedAgentStatusController Controller(Guid actor, string kind = "account", bool live = false, ManagedNetwork? source = null)
            {
                var ctx = new DefaultHttpContext { User = new ClaimsPrincipal(
                    new ClaimsIdentity([new(ClaimTypes.NameIdentifier,actor.ToString()),new("token_use",kind),
                        new("mystic_session",Guid.NewGuid().ToString())],"test")), RequestServices = services };
                ctx.Request.Headers.Authorization = "Bearer fixture.account";
                return new(source ?? network,team,live?strict:config,null!) { ControllerContext = new() { HttpContext = ctx } };
            }
            var api = Controller(owner);
            async Task<ManagedAgentStatus> Now() => (ManagedAgentStatus)((OkObjectResult)await api.Status(agent.Id,null,0,default)).Value!;
            Task<IActionResult> Mcp(ManagedAgentStatusController c, string method, string name = "managed.agent.status") =>
                c.Mcp(agent.Id,new JsonRpcRequest{Method=method,Id=JsonSerializer.SerializeToElement(1),
                    Params=JsonSerializer.SerializeToElement(new{name,arguments=new{}})},default);
            var unknown = await Now();
            Check(unknown.State=="unknown" && unknown.Seen is null,"Unreported agent was advertised online");
            Check(await api.Status(agent.Id,unknown.Cursor,0,default) is NoContentResult,"Cursor was not idempotent");
            var waiting = api.Status(agent.Id,unknown.Cursor,5,default);
            void Report(string[] healthy, string? error = null) => stations.CheckIn(agent.Id,new StationReport(healthy,error,
                Machine:new string('a',64),Inventory:new AgentPlatformInventory("linux","x64",8,"1.2.3")));
            Report(["agent"]);
            var online = (ManagedAgentStatus)((OkObjectResult)await waiting).Value!;
            Check(online.State=="online" && online.Cursor!=unknown.Cursor,"Long poll did not see station check-in");
            var tools=(McpListToolsResult)((JsonRpcResponse)((OkObjectResult)await Mcp(api,"tools/list")).Value!).Result!;
            Check(tools.Tools.Count==1 && tools.Tools[0].Name=="managed.agent.status" && tools.Tools[0].Annotations.ReadOnlyHint==true,"Unexpected tools");
            await CheckRegisteredRoutesAsync(tools.Tools[0].Name);
            var reply=(McpCallToolResult)((JsonRpcResponse)((OkObjectResult)await Mcp(api,"tools/call")).Value!).Result!;
            Check(reply.Content.Single().Text==JsonSerializer.Serialize(online,json),"MCP differs from the HTTP snapshot");
            var unknownTool=(JsonRpcResponse)((OkObjectResult)await Mcp(api,"tools/call","other")).Value!;
            Check(unknownTool.Error?.Code==-32602,"Unexpected tool accepted");
            foreach(var caller in new[]{Controller(Guid.NewGuid()),Controller(owner,"device"),Controller(owner,"service")})
                Check(await caller.Status(agent.Id,null,0,default) is NotFoundResult && await Mcp(caller,"tools/list") is NotFoundResult,"Scope leaked");
            using var cancel = new CancellationTokenSource();
            var cancelled = api.Status(agent.Id,online.Cursor,5,cancel.Token);
            cancel.Cancel();
            try { await cancelled; throw new Exception("Poll ignored cancellation"); } catch(OperationCanceledException) { }
            async Task<ManagedAgentStatus> FromMcp(ManagedAgentStatusController c)
            {
                var body = (McpCallToolResult)((JsonRpcResponse)((OkObjectResult)await Mcp(c,"tools/call")).Value!).Result!;
                var text = body.Content.Single().Text!;
                using var payload = JsonDocument.Parse(text);
                Check(!text.Contains("private-") && payload.RootElement.EnumerateObject().Select(x=>x.Name)
                    .ToHashSet().SetEquals(["id","state","seen","cursor"]),
                    "Unexpected fields on Agent status");
                return JsonSerializer.Deserialize<ManagedAgentStatus>(text,json)!;
            }

            var service = Controller(owner, "service");
            ((ClaimsIdentity)service.User.Identity!).AddClaim(new(ClaimTypes.Role,"system.developer"));
            var restricted = new ManagedNetworkController(network, null!, state, null!, team, null!)
                { ControllerContext = service.ControllerContext };
            var legacy = new StationsController(stations) { ControllerContext = service.ControllerContext };
            Check(restricted.Topology() is UnauthorizedResult && restricted.Access(agent.Id) is UnauthorizedResult &&
                legacy.List() is ForbidResult, "service could bypass status access through the topology");

            restricted.ControllerContext = api.ControllerContext;
            Check(restricted.Topology() is OkObjectResult && restricted.Access(agent.Id) is OkObjectResult,
                "owner lost the authorized graph or access check");
            var regular = Controller(member);
            restricted.ControllerContext = regular.ControllerContext;
            legacy.ControllerContext = regular.ControllerContext;
            Check(restricted.Topology() is OkObjectResult && restricted.Access(agent.Id) is OkObjectResult &&
                legacy.List() is ForbidResult, "membership or developer-list boundary changed");
            var developer = Controller(Guid.NewGuid());
            ((ClaimsIdentity)developer.User.Identity!).AddClaim(new(ClaimTypes.Role,"system.developer"));
            legacy.ControllerContext = developer.ControllerContext;
            Check(legacy.List() is OkObjectResult, "current developer lost diagnostic list");

            var received = clock.Now;
            clock.Now = received.AddSeconds(30).AddTicks(-1);
            Check((await Now()).State == "online", "Agent expired early");
            clock.Now = received.AddSeconds(30);
            var stale = await Now();
            Check(stale.State == "unknown" && stale.Seen == received && stale.Cursor != online.Cursor && stale == await FromMcp(api),
                "REST and MCP lost the last receipt at exactly thirty seconds");
            Check(await api.Status(agent.Id,stale.Cursor,0,default) is NoContentResult, "stale cursor replay");
            Report(["agent"],"private-error");
            var issue = await Now();
            Check(issue.State == "offline" && issue == await FromMcp(api), "error advertised as a working Agent");
            var projection = network.Topology(owner,false).Single(row => row.Node.Id == agent.Id);
            Check(projection.Report is { Healthy.Length: 0 } && !JsonSerializer.Serialize(projection,json).Contains("private-"),
                "unsafe or misleading station projection");
            Check(!network.Topology(owner,true).Any(row => row.Node.Kind == "audit"), "developer received private Audit");
            Check(network.Report(agent.Id) is { Error:"private-error", Healthy:["agent"] },
                "display sanitization changed internal diagnostics");
            var list = JsonSerializer.Serialize(stations.List(),json);
            Check(!list.Contains("private-") && !list.Contains("linux") && list.Contains(agent.Id.ToString()),
                "legacy list leaked Audit, raw error or hardware");
            stations.FlushReceipts();
            using (var cold = new StationRegistry(config,options,null!,clock))
            {
                var restarted = new ManagedNetwork(state,config,null!,cold);
                var coldApi = Controller(owner,source:restarted);
                Check(await FromMcp(coldApi) is { State:"unknown" } previous && previous.Seen == issue.Seen &&
                    restarted.Topology(owner,false).Single(row=>row.Node.Id==agent.Id).Report is null,
                    "restart revived Agent status or lost the checkpoint");
            }
            foreach (var id in new[]{local.Id,global.Id,agent.Id})
            {
                Check(stations.SetEnabled(id,false),"failed to disable registration");
                Check(await api.Status(agent.Id,null,0,default) is NotFoundResult && await Mcp(api,"tools/list") is NotFoundResult &&
                    !network.Topology(owner,false).Any(row => row.Node.Id == agent.Id && row.Report is not null),
                    "revoked registration still exposed Agent");
                if (id != agent.Id) Check(network.Report(agent.Id) is not null,
                    "parent display revocation discarded internal diagnostic evidence");
                Check(stations.SetEnabled(id,true),"failed to restore registration");
                Check((await Now()) is { State:"unknown", Seen:null }, "restored parent revived an old report");
                Report(["agent"]);
            }
            var valid = await Now();
            var memberPoll = Controller(member).Status(agent.Id,valid.Cursor,5,default);
            Save(grant:false);
            Check(await memberPoll.WaitAsync(TimeSpan.FromSeconds(3)) is NotFoundResult, "waiting member kept access");
            Save();
            var assignmentPoll = api.Status(agent.Id,valid.Cursor,5,default);
            Save(moved:true);
            Check(await assignmentPoll.WaitAsync(TimeSpan.FromSeconds(3)) is NotFoundResult,
                "same owner received a response after reassignment");
            Check((await Now()).State == "unknown" && (await FromMcp(api)).Seen is null, "new site inherited previous report");
            Save(site:false);
            Check(await Mcp(api,"tools/call") is NotFoundResult, "disabled site exposed a child");
            Save(organization:false);
            Check(await api.Status(agent.Id,null,0,default) is NotFoundResult, "disabled organization exposed a child");
            Save();
            var live = Controller(owner,live:true);
            Report(["agent"]);
            var verifiedAt = clock.Now;
            auth.BeforeFinal = () => clock.Now = verifiedAt.AddSeconds(30);
            Check(await FromMcp(live) is { State:"unknown" } updated && updated.Seen == verifiedAt &&
                auth.Calls == 2, "stale result crossed final live-session validation");
            Report(["agent"]);
            auth.Calls = 0;
            auth.BeforeFinal = () => Save(moved:true);
            Check(await Mcp(live,"tools/call") is StatusCodeResult { StatusCode: 401 or 404 }, "MCP leaked reassigned station");
            Save();
            auth.Calls = 0;
            auth.BeforeFinal = null;
            auth.Final = HttpStatusCode.Unauthorized;
            Check(await live.Status(agent.Id,null,0,default) is StatusCodeResult {StatusCode:401},"live revocation exposed snapshot");
            auth.Calls = 0;
            auth.Final = HttpStatusCode.ServiceUnavailable;
            Check(await Mcp(live,"tools/list") is StatusCodeResult {StatusCode:503},"Auth outage exposed tools");
            Report([]);
            Check((await Now()).State=="offline","Fresh snapshot missed offline transition after reconnect");
            var offline = await Now();
            var pending = api.Status(agent.Id,offline.Cursor,1,default);
            Save(false);
            Check(await pending is NotFoundResult,"Revoked target returned data");
            Console.WriteLine("PASS: managed Agent REST, MCP, long polling, account scopes, cancellation and reconnection");
        }
        finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); dir.Delete(true); }
    }
}
