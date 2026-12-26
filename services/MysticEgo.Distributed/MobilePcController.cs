using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Models.Commands.SignalR;
using Models.Commands.SignalR.Hub;

namespace MysticEgo.Distributed;

[ApiController,RequireCurrentAccount,Authorize(Policy="operator"),Route("api/v1/mobile-pc/mcp")]
[ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class MobilePcController(NodeOptions node,INodeAccessPolicy access,IClientRegistry registry,
    ICapabilityStore capabilities,INodeCommandService commands,IConfiguration config):ControllerBase
{
    private static readonly SemaphoreSlim InFlight=new(2);
    private static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web);
    private const string Propose = "mobile.launch.propose";
    private const string ReadStatus = "mobile.launch.status";

    private bool Allowed()=>node.Kind==NodeKind.Orchestra&&EcosystemHierarchy.IsDeveloper(User)&&access.CanCommand(User)&&
        LiveAccountBoundary.Decide(User,true,false)==LiveAccountBoundary.Decision.Validate&&
        Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var account)&&
        MobilePcPolicy.OwnerAllowed(account,config["MobilePc:OwnerId"]);

    private sealed record Station(Guid Id, string Name, bool Online, DateTime LastSeenUtc,
        string[] Actions, bool CanPropose, bool CanReadStatus);

    // Discovery and dispatch use the same permission checks. A catalog snapshot
    // is never authority for a later call, even on the same connection.
    private async Task<Station?> StationAsync(Guid id, CancellationToken ct)
    {
        if (await registry.GetByIdAsync(id, ct) is not { } client || client.ClientId != id) return null;
        if (!client.Online) return new(id, client.MachineName, false, client.LastSeenAt, [], false, false);
        var supported = await capabilities.GetAsync(id, ct);
        bool Available(string command) => supported.Any(c => c.Id.Value == command)
            && access.SensitiveAllowed(User, command, false);
        var launch = bool.TryParse(config["MobilePc:LaunchProposalsEnabled"], out var enabled) && enabled;
        return new(id, client.MachineName, true, client.LastSeenAt,
            MobilePcPolicy.Actions.Where(Available).ToArray(),
            launch && Available(Propose), launch && Available(ReadStatus));
    }

    private static object[] Tools(List<Station> stations)
    {
        object Schema(Dictionary<string,object> properties, string[] required) =>
            new { type = "object", properties, required, additionalProperties = false };
        var uuid = new { type = "string", format = "uuid" };
        var tools = new List<object>
        {
            new { name = "pc.list", description = "List configured stations and actions available on each.",
                inputSchema = Schema(new(), []) }
        };
        var actions = MobilePcPolicy.Actions.Where(action => stations.Any(s => s.Actions.Contains(action))).ToArray();
        if (actions.Length > 0)
            tools.Add(new { name = "pc.diagnose", description = "Read limited telemetry. Check pc.list for actions on this station.",
                inputSchema = Schema(new() { ["targetId"] = uuid, ["action"] = new { type = "string", @enum = actions } }, ["targetId","action"]) });
        if (stations.Any(s => s.CanPropose))
            tools.Add(new { name = "pc.launch.propose", description = "Request local PC owner approval for a locally allowlisted alias. Does not launch.",
                inputSchema = Schema(new() { ["targetId"] = uuid, ["alias"] = new { type = "string", maxLength = 40 } }, ["targetId","alias"]) });
        if (stations.Any(s => s.CanReadStatus))
            tools.Add(new { name = "pc.launch.status", description = "Read a short-lived launch proposal status.",
                inputSchema = Schema(new() { ["targetId"] = uuid, ["requestId"] = uuid }, ["targetId","requestId"]) });
        return tools.ToArray();
    }

    [HttpPost,RequestSizeLimit(4096)]
    public Task<IActionResult> Post(JsonElement q,CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        if (!Allowed()) return Task.FromResult<IActionResult>(Forbid());
        return McpAccountRequest.RunAsync(HttpContext, config, _ => Task.FromResult(Allowed()),
            token => ExecuteAsync(q, token), ct);
    }

    private async Task<IActionResult> ExecuteAsync(JsonElement q, CancellationToken ct)
    {
        if(q.ValueKind!=JsonValueKind.Object||!q.TryGetProperty("jsonrpc",out var version)||version.ValueKind!=JsonValueKind.String||version.GetString()!="2.0"||
            !q.TryGetProperty("method",out var methodValue)||methodValue.ValueKind!=JsonValueKind.String)return BadRequest();
        var method=methodValue.GetString();
        if(!q.TryGetProperty("id",out var id))return method=="notifications/initialized"?Accepted():BadRequest();
        if(id.ValueKind is not (JsonValueKind.String or JsonValueKind.Number))return BadRequest();
        IActionResult Result(object result)=>Ok(new{jsonrpc="2.0",id,result});
        IActionResult Error(int code,string message)=>Ok(new{jsonrpc="2.0",id,error=new{code,message}});
        IActionResult Content(object value)=>Result(new{content=new[]{new{type="text",text=JsonSerializer.Serialize(value,Json)}},isError=false});
        if(method=="initialize")return Result(new{protocolVersion="2024-11-05",capabilities=new{tools=new{}},serverInfo=new{name="MysticEgo Mobile PC diagnostics",version="0.1"}});
        if(method=="ping")return Result(new{});
        var allowed = MobilePcPolicy.Targets(config["MobilePc:AllowedTargets"]);
        async Task<List<Station>> StationsAsync()
        {
            var rows = new List<Station>();
            foreach (var targetId in allowed.Order())
            {
                ct.ThrowIfCancellationRequested();
                if (await StationAsync(targetId, ct) is { } station) rows.Add(station);
            }
            return rows;
        }
        if (method == "tools/list") return Result(new { tools = Tools(await StationsAsync()) });
        if(method!="tools/call")return Error(-32601,"Method not found");
        if(!q.TryGetProperty("params",out var p)||p.ValueKind!=JsonValueKind.Object||
            !p.TryGetProperty("name",out var name)||name.ValueKind!=JsonValueKind.String||
            !p.TryGetProperty("arguments",out var args)||args.ValueKind!=JsonValueKind.Object)return Error(-32602,"Invalid arguments");
        if (name.GetString() == "pc.list" && !args.EnumerateObject().Any()) return Content(await StationsAsync());
        if(name.GetString() is "pc.launch.propose" or "pc.launch.status")
        {
            var propose=name.GetString()=="pc.launch.propose";
            var parameter=propose?"alias":"requestId";
            if(args.EnumerateObject().Count()!=2||!args.TryGetProperty("targetId",out var targetValue)||targetValue.ValueKind!=JsonValueKind.String||!targetValue.TryGetGuid(out var station)||
                !args.TryGetProperty(parameter,out var value)||value.ValueKind!=JsonValueKind.String||
                (propose?!MobileLaunchQueue.ValidAlias(value.GetString()):!Guid.TryParse(value.GetString(),out _)))return Error(-32602,"Invalid arguments");
            var command = propose ? Propose : ReadStatus;
            if (!allowed.Contains(station) || await StationAsync(station, ct) is not { } row ||
                !(propose ? row.CanPropose : row.CanReadStatus)) return Error(-32602, "Target or proposal unavailable");
            if(!await InFlight.WaitAsync(0,ct))return Error(-32000,"Request limit reached");
            try{
                if(await commands.Dispatch(new(station,command,value.GetString(),null,15,false),User.Identity?.Name,ct) is not CommandExecutionResult execution||!execution.Success||execution.StructuredOutput is null)return Error(-32000,"Proposal unavailable");
                var output=JsonSerializer.SerializeToElement(execution.StructuredOutput,Json);
                if(output.ValueKind!=JsonValueKind.Object||!output.TryGetProperty("id",out var rid)||rid.ValueKind!=JsonValueKind.String||!rid.TryGetGuid(out var requestId)||requestId==Guid.Empty||
                    (!propose && requestId!=Guid.Parse(value.GetString()!))||
                    !output.TryGetProperty("alias",out var alias)||alias.ValueKind!=JsonValueKind.String||!MobileLaunchQueue.ValidAlias(alias.GetString())||
                    (propose && alias.GetString()!=value.GetString())||
                    !output.TryGetProperty("state",out var status)||status.ValueKind!=JsonValueKind.String||status.GetString() is not ("pending" or "claimed" or "declined" or "expired" or "launch-requested" or "failed")||
                    !output.TryGetProperty("expires",out var expires)||expires.ValueKind!=JsonValueKind.String||!expires.TryGetDateTimeOffset(out var expiration))return Error(-32000,"Invalid proposal response");
                return Content(new{targetId=station,id=requestId,alias=alias.GetString(),state=status.GetString(),expires=expiration});
            }catch(Exception ex) when(ex is NodeApiException or InvalidOperationException or JsonException or TimeoutException or HttpRequestException){return Error(-32000,"Proposal unavailable");}
            finally{InFlight.Release();}
        }
        if(name.GetString()!="pc.diagnose"||args.EnumerateObject().Count()!=2||
            !args.TryGetProperty("targetId",out var t)||t.ValueKind!=JsonValueKind.String||!t.TryGetGuid(out var target)||
            !args.TryGetProperty("action",out var a)||a.ValueKind!=JsonValueKind.String||!MobilePcPolicy.ActionAllowed(a.GetString()))
            return Error(-32602,"Invalid arguments");
        var action=a.GetString()!;
        if (!allowed.Contains(target) || await StationAsync(target, ct) is not { } selected ||
            !selected.Actions.Contains(action, StringComparer.Ordinal)) return Error(-32602, "Target or action unavailable");
        if(!await InFlight.WaitAsync(0,ct))return Error(-32000,"Diagnostic limit reached");
        try
        {
            // The existing dispatcher records the account, target and outcome; never dispatch arbitrary arguments.
            if(await commands.Dispatch(new(target,action,"",null,15,false),User.Identity?.Name,ct) is not CommandExecutionResult result||
                !result.Success||result.StructuredOutput is null)return Error(-32000,"Diagnostic unavailable");
            var filtered=MobilePcPolicy.Filter(action,JsonSerializer.SerializeToElement(result.StructuredOutput,Json));
            return filtered.Count==0?Error(-32000,"No supported telemetry returned"):Content(new{targetId=target,action,executionId=result.ExecutionId,data=filtered});
        }
        catch(Exception error) when(error is NodeApiException or InvalidOperationException or JsonException or TimeoutException or HttpRequestException)
        {return Error(-32000,"Diagnostic unavailable");}
        finally{InFlight.Release();}
    }
}
