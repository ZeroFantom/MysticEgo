using System.Diagnostics;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using Models.Commands.Mcp;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

public sealed record ManagedAgentStatus(Guid Id, string State, DateTimeOffset? Seen, string Cursor)
{
    internal static ManagedAgentStatus Read(Guid id, StationObservation? report)
    {
        var state = report is null ? "unknown" : report.Healthy.Contains("agent") ? "online" : "offline";
        return new(id, state, report?.Seen, $"{id:N}.{state}.{report?.Seen.UtcTicks ?? 0:x}");
    }
}

[ApiController, Authorize(Policy = "operator"), RequireCurrentAccount]
[Route("api/v1/managed/agents/{id:guid}"), ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ManagedAgentStatusController(ManagedNetwork network, DevelopmentTeam team,
    IConfiguration config, IMcpDispatcher dispatcher) : ControllerBase
{
    private const string Tool = "managed.agent.status";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private async Task<bool> CanRead(Guid id, CancellationToken ct)
    {
        if (LiveAccountBoundary.Decide(User, true, false) != LiveAccountBoundary.Decision.Validate ||
            !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var account) || account == Guid.Empty ||
            network.Find(id) is not { Enabled: true, Kind: "agent" } node) return false;
        return network.CanRead(node, account, false) || team.IsOwner(User) || await team.IsMember(User, ct);
    }

    private async Task<IActionResult> WithAccess(Guid id, Func<CancellationToken, Task<IActionResult>> read, CancellationToken ct)
    {
        if (!await CanRead(id, ct)) return NotFound();
        return await McpAccountRequest.RunAsync(HttpContext, config, token => CanRead(id, token), async token =>
        {
            var result = await read(token);
            return await CanRead(id, token) ? result : NotFound();
        }, ct);
    }

    [HttpGet("status"), ApiCapability(Tool, "Состояние доступной рабочей станции", "orchestra")]
    public Task<IActionResult> Status(Guid id, [FromQuery] string? after, [FromQuery] int waitSeconds, CancellationToken ct)
    {
        if (after?.Length > 80 || waitSeconds is < 0 or > 15) return Task.FromResult<IActionResult>(BadRequest());
        return WithAccess(id, async token =>
        {
            var clock = Stopwatch.StartNew();
            var timeout = TimeSpan.FromSeconds(waitSeconds);
            while (true)
            {
                token.ThrowIfCancellationRequested();
                var status = ManagedAgentStatus.Read(id, network.Report(id));
                if (status.Cursor != after) return Ok(status);
                var remaining = timeout - clock.Elapsed;
                if (remaining <= TimeSpan.Zero) return NoContent();
                await Task.Delay(TimeSpan.FromMilliseconds(Math.Min(remaining.TotalMilliseconds, 1000)), token);
            }
        }, ct);
    }

    [HttpPost("mcp"), RequestSizeLimit(8192)]
    public Task<IActionResult> Mcp(Guid id, JsonRpcRequest request, CancellationToken ct) => WithAccess(id, async token =>
    {
        if (request.JsonRpc != "2.0") return BadRequest();
        if (request.Method == "notifications/initialized" && request.Id is null) return Accepted();
        if (request.Id is not { ValueKind: JsonValueKind.Number or JsonValueKind.String }) return BadRequest();
        var response = new JsonRpcResponse { Id = request.Id };
        switch (request.Method)
        {
            case "initialize":
            case "ping":
                return Ok(await dispatcher.DispatchAsync(request, token));
            case "tools/list":
                var descriptor = new McpToolDescriptor { Name = Tool, Description = "Прочитать состояние выбранного Agent и время последнего действующего отчёта." };
                descriptor.Annotations.ReadOnlyHint = true;
                response.Result = new McpListToolsResult { Tools = [descriptor] };
                break;
            case "tools/call":
                if (request.Params is not { ValueKind: JsonValueKind.Object } p ||
                    !p.TryGetProperty("name", out var name) || name.ValueKind != JsonValueKind.String || name.GetString() != Tool ||
                    p.TryGetProperty("arguments", out var args) && (args.ValueKind != JsonValueKind.Object || args.EnumerateObject().Any()))
                    response.Error = new JsonRpcError { Code = -32602, Message = "Неизвестный инструмент или неверные аргументы." };
                else response.Result = McpCallToolResult.Ok(JsonSerializer.Serialize(ManagedAgentStatus.Read(id, network.Report(id)), Json));
                break;
            default:
                response.Error = new JsonRpcError { Code = -32601, Message = "Метод не найден." };
                break;
        }
        return Ok(response);
    }, ct);
}
