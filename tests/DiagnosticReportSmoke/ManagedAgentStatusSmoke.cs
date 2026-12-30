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
            var options = new NodeOptions { DataPath = Path.Combine(dir.FullName, "node.db") };
            var state = new NodeState(options);
            var stations = new StationRegistry(config, options, null!);
            var network = new ManagedNetwork(state, config, null!, stations);
            var team = new DevelopmentTeam(state, config);
            var owner = Guid.NewGuid();
            var global = new ManagedNode(Guid.NewGuid(),"global","Организация",Guid.Empty,owner,null,null,"","native",true);
            var local = new ManagedNode(Guid.NewGuid(),"local","Клуб",global.Id,null,null,null,"","native",true);
            var agent = new ManagedNode(Guid.NewGuid(),"agent","ПК",local.Id,null,null,null,"","native",true);
            var index = Path.Combine(dir.CreateSubdirectory("managed").FullName, "nodes.json");
            void Save(bool enabled) => File.WriteAllText(index,JsonSerializer.Serialize(new[]{global,local,agent with {Enabled=enabled}},json));
            Save(true);
            File.WriteAllText(Path.Combine(dir.FullName, "stations.json"),
                JsonSerializer.Serialize(new[]{new Station(agent.Id,agent.Name,["agent"],true)},json));
            ManagedAgentStatusController Controller(Guid actor, string kind = "account") => new(network,team,config,null!)
            {
                ControllerContext = new() { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(
                    new ClaimsIdentity([new(ClaimTypes.NameIdentifier,actor.ToString()),new("token_use",kind),
                        new("mystic_session",Guid.NewGuid().ToString())],"test")) } }
            };
            var api = Controller(owner);
            async Task<ManagedAgentStatus> Now() => (ManagedAgentStatus)((OkObjectResult)await api.Status(agent.Id,null,0,default)).Value!;
            Task<IActionResult> Mcp(ManagedAgentStatusController c, string method, string name = "managed.agent.status") =>
                c.Mcp(agent.Id,new JsonRpcRequest{Method=method,Id=JsonSerializer.SerializeToElement(1),
                    Params=JsonSerializer.SerializeToElement(new{name,arguments=new{}})},default);
            var unknown = await Now();
            Check(unknown.State=="unknown" && unknown.Seen is null,"Unreported agent was advertised online");
            Check(await api.Status(agent.Id,unknown.Cursor,0,default) is NoContentResult,"Cursor was not idempotent");
            var waiting = api.Status(agent.Id,unknown.Cursor,5,default);
            void Report(string[] healthy) => stations.CheckIn(agent.Id,new StationReport(healthy,null,Machine:new string('a',64)));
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
            foreach(var caller in new[]{Controller(Guid.NewGuid()),Controller(owner,"device")})
                Check(await caller.Status(agent.Id,null,0,default) is NotFoundResult && await Mcp(caller,"tools/list") is NotFoundResult,"Scope leaked");
            using var cancel = new CancellationTokenSource();
            var cancelled = api.Status(agent.Id,online.Cursor,5,cancel.Token);
            cancel.Cancel();
            try { await cancelled; throw new Exception("Poll ignored cancellation"); } catch(OperationCanceledException) { }
            Report([]);
            Check((await Now()).State=="offline","Fresh snapshot missed offline transition after reconnect");
            var offline = await Now();
            var pending = api.Status(agent.Id,offline.Cursor,1,default);
            Save(false);
            Check(await pending is NotFoundResult,"Revoked target returned data");
            Console.WriteLine("PASS: managed Agent REST, MCP, long polling, account scopes, cancellation and reconnection");
        }
        finally { dir.Delete(true); }
    }
}
