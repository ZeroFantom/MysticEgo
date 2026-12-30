using System.Diagnostics;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using Models.Commands.Mcp;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

/// <summary>Минимальный снимок состояния Agent. Время последнего отчёта может пережить его актуальность.</summary>
public sealed record ManagedAgentStatus(Guid Id, string State, DateTimeOffset? Seen, string Cursor)
{
    internal static ManagedAgentStatus Read(Guid id, FleetObservation report)
    {
        var state = report.State switch
        {
            ReportState.Current => "online",
            ReportState.Issue => "offline",
            _ => "unknown"
        };
        return new(id, state, report.Seen, $"{id:N}.{state}.{report.Seen?.UtcTicks ?? 0:x}");
    }
}

/// <summary>Чтение одного назначенного Agent через REST и диагностический MCP без доступа к устройству.</summary>
[ApiController, Authorize(Policy = "operator"), RequireCurrentAccount]
[Route("api/v1/managed/agents/{id:guid}"), ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ManagedAgentStatusController(ManagedNetwork network, DevelopmentTeam team,
    IConfiguration config, IMcpDispatcher dispatcher) : ControllerBase
{
    private const string Tool = "managed.agent.status";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private sealed record Scope(Guid Actor, Guid Session, FleetRoute Route);
    private sealed record Snapshot(Scope Scope, ManagedAgentStatus Status);

    private async Task<Snapshot?> Read(Guid id, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        if (LiveAccountBoundary.Decide(User, true, false) != LiveAccountBoundary.Decision.Validate ||
            !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var account) || account == Guid.Empty ||
            !Guid.TryParse(User.FindFirstValue("mystic_session"), out var session)) return null;
        var view = network.AgentObservation(id, account, team.IsOwner(User));
        if (view is null && await team.IsMember(User, ct))
            view = network.AgentObservation(id, account, true);
        return view is { } current
            ? new(new(account, session, current.Route), ManagedAgentStatus.Read(id, current.Report)) : null;
    }

    private async Task<IActionResult> WithAccess(Guid id, Func<ManagedAgentStatus, IActionResult> respond,
        CancellationToken ct, string? after = null, int waitSeconds = 0, JsonRpcRequest? handshake = null)
    {
        if (await Read(id, ct) is not { } initial) return NotFound();
        var originalBearer = Request.Headers.Authorization;
        async Task<Snapshot?> Current(CancellationToken token)
        {
            var next = await Read(id, token);
            return next?.Scope == initial.Scope && originalBearer == Request.Headers.Authorization ? next : null;
        }

        var result = await McpAccountRequest.RunAsync(HttpContext, config, async token => await Current(token) is not null,
            async token =>
            {
                if (handshake is not null) return Ok(await dispatcher.DispatchAsync(handshake, token));
                var clock = Stopwatch.StartNew();
                var remaining = TimeSpan.FromSeconds(waitSeconds);
                var snapshot = initial;
                while (remaining > TimeSpan.Zero && snapshot.Status.Cursor == after)
                {
                    await Task.Delay(TimeSpan.FromMilliseconds(Math.Min(remaining.TotalMilliseconds, 1000)), token);
                    if (await Current(token) is not { } updated) return NotFound();
                    snapshot = updated;
                    remaining = TimeSpan.FromSeconds(waitSeconds) - clock.Elapsed;
                }
                return NoContent();
            }, ct);

        if (result is not (NoContentResult or OkObjectResult)) return result;
        // The last remote Auth check itself can cross 30 seconds or a reassignment.
        // Project both REST and MCP only after that await, preserving the original route.
        if (await Current(ct) is not { } final) return NotFound();
        return handshake is not null ? result : respond(final.Status);
    }

    /// <summary>Возвращает снимок сразу либо ждёт смены курсора до 15 секунд.</summary>
    [HttpGet("status"), ApiCapability(Tool, "Состояние доступной рабочей станции", "orchestra")]
    public Task<IActionResult> Status(Guid id, [FromQuery] string? after, [FromQuery] int waitSeconds, CancellationToken ct)
    {
        if (after?.Length > 80 || waitSeconds is < 0 or > 15) return Task.FromResult<IActionResult>(BadRequest());
        return WithAccess(id, status => status.Cursor == after ? NoContent() : Ok(status), ct, after, waitSeconds);
    }

    /// <summary>Публикует только инструмент чтения состояния выбранной станции, без параметров выбора цели.</summary>
    [HttpPost("mcp"), RequestSizeLimit(8192)]
    public Task<IActionResult> Mcp(Guid id, JsonRpcRequest request, CancellationToken ct)
    {
        var handshake = request.JsonRpc == "2.0" && request.Method is "initialize" or "ping" &&
            request.Id is { ValueKind: JsonValueKind.Number or JsonValueKind.String };
        return WithAccess(id, status => McpResponse(request, status), ct, handshake: handshake ? request : null);
    }

    private IActionResult McpResponse(JsonRpcRequest request, ManagedAgentStatus status)
    {
        if (request.JsonRpc != "2.0") return BadRequest();
        if (request.Method == "notifications/initialized" && request.Id is null) return Accepted();
        if (request.Id is not { ValueKind: JsonValueKind.Number or JsonValueKind.String }) return BadRequest();
        var response = new JsonRpcResponse { Id = request.Id };
        switch (request.Method)
        {
            case "tools/list":
                var descriptor = new McpToolDescriptor { Name = Tool, Description = "Прочитать состояние выбранного Agent и время последнего отчёта." };
                descriptor.Annotations.ReadOnlyHint = true;
                response.Result = new McpListToolsResult { Tools = [descriptor] };
                break;
            case "tools/call":
                if (request.Params is not { ValueKind: JsonValueKind.Object } p ||
                    !p.TryGetProperty("name", out var name) || name.ValueKind != JsonValueKind.String || name.GetString() != Tool ||
                    p.TryGetProperty("arguments", out var args) && (args.ValueKind != JsonValueKind.Object || args.EnumerateObject().Any()))
                    response.Error = new JsonRpcError { Code = -32602, Message = "Неизвестный инструмент или неверные аргументы." };
                else response.Result = McpCallToolResult.Ok(JsonSerializer.Serialize(status, Json));
                break;
            default:
                response.Error = new JsonRpcError { Code = -32601, Message = "Метод не найден." };
                break;
        }
        return Ok(response);
    }
}
