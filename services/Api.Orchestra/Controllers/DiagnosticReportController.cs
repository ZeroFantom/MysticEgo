using System.Globalization;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController, Authorize(Policy = "operator"), Route("api/v1/orchestra/diagnostics/report")]
public sealed class DiagnosticReportController(DevelopmentTeam team, DatabaseMaintenance database,
    ServerTelemetry telemetry, OptionalDependencyState dependencies, ManagedNetwork network, ServiceLoadMonitor serviceLoads) : ControllerBase
{
    private static string SafeState(string? value) => value is "available" or "degraded" or "unavailable" or "repairing"
        or "checking" or "disabled" or "external" or "missing" or "waiting" or "unreachable" or "unreadable"
        or "reporting" or "current" or "ready" or "downloading" or "switching" or "failed" or "running" or "done"
        ? value : "unknown";
    private static string SafeReason(string? value) => value is "invalid-upstream-url" or "upstream-http-error" or "timeout" or "connection-failed" or "CalledProcessError" or "TimeoutExpired" or "OSError" or "PermissionError" or "FileNotFoundError" or "ValueError" or "RuntimeError" or "OtherError" or "trusted-package-incomplete" or "service-start-failed" or "local-service-validation-failed" ? value : "";
    private static string SafeTag(string? value) => value is not null && value.Length <= 90 &&
        System.Text.RegularExpressions.Regex.IsMatch(value, @"\Av[0-9][a-zA-Z0-9._-]*\z") ? value : "unknown";
    private static string SafeName(string value) => value is "auth" or "orchestra" or "global" or "local" or "audit" or "agent"
        or "database" or "docker" or "lmstudio" or "voice" or "postgres-service" or "worker" or "metrics-source" or "monitoring"
        or "postgres" or "postgres-native" or "prepare-postgres" or "auth-postgres" or "model-connect" ? value : "other";
    private static object?[] Component(string origin, InfrastructureMaintenanceController.Component c) =>
        [origin, SafeName(c.Name), SafeState(c.State), c.CheckedAt, null, null, SafeReason(c.Reason)];
    private static object?[] Database(DatabaseMaintenance.Result c) =>
        ["database-history", "database", SafeState(c.State), c.CheckedAt, null, null,
            c.Message.StartsWith("PostgreSQL:", StringComparison.Ordinal) ? "PostgreSQL" :
            c.Message.StartsWith("SQLite:", StringComparison.Ordinal) ? "SQLite" : "unknown"];
    private static object?[] Peer(string origin, CapabilityHealth c) =>
        [origin, SafeName(c.Name), SafeState(c.State), c.CheckedAt, c.HttpStatus, c.LatencyMs, SafeReason(c.Reason)];

    private static readonly HashSet<string> UnitNames = new(StringComparer.Ordinal)
    {
        "mysticego-orchestra.service","mysticego-orchestra-updater.service","mysticego-orchestra-updater.timer",
        "mysticego-infrastructure-reconcile.service","mysticego-infrastructure-reconcile.timer","mysticego-local-setup.socket",
        "mysticego-default-model.service","mysticego-lmstudio.service","mysticego-voice.service","docker.service",
        "postgresql.service","postgresql@16-mysticego.service","caddy.service"
    };
    private static async Task<object?[][]> HostUnits(CancellationToken ct)
    {
        if (!OperatingSystem.IsLinux()) return [];
        try
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(TimeSpan.FromSeconds(6));
            using var socket = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
            await socket.ConnectAsync(new UnixDomainSocketEndPoint("/var/lib/mysticego/local-setup.sock"),deadline.Token);
            using var stream = new NetworkStream(socket);
            await stream.WriteAsync(Encoding.UTF8.GetBytes("diagnostic-host\n"),deadline.Token);
            using var reader = new StreamReader(stream);
            var line = await reader.ReadLineAsync(deadline.Token);
            if (line is null || line.Length > 32768) return [];
            using var doc=JsonDocument.Parse(line);
            if (!doc.RootElement.TryGetProperty("units",out var units) || units.ValueKind!=JsonValueKind.Array) return [];
            var rows=new List<object?[]>();
            foreach(var unit in units.EnumerateArray().Take(20))
            {
                string? Read(string key) => unit.ValueKind==JsonValueKind.Object && unit.TryGetProperty(key,out var value)
                    && value.ValueKind==JsonValueKind.String && value.GetString() is {Length:<=80} text
                    && Regex.IsMatch(text,@"\A[a-zA-Z0-9@_.-]+\z") ? text : null;
                if(Read("Id") is not { } id || !UnitNames.Contains(id)) continue;
                rows.Add([id,Read("LoadState"),Read("ActiveState"),Read("SubState"),Read("Result"),
                    int.TryParse(Read("ExecMainStatus"),out var exit)?exit:null,
                    int.TryParse(Read("NRestarts"),out var restarts)?restarts:null]);
            }
            return rows.ToArray();
        }
        catch(Exception error) when(error is SocketException or IOException or OperationCanceledException or JsonException) { return []; }
    }

    [HttpGet, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Download([FromQuery] string format = "json", [FromQuery] string scope = "all", CancellationToken ct = default)
    {
        if (!team.IsOwner(User)) return Forbid();
        if (format is not ("json" or "txt" or "xlsx")) return BadRequest(new { error = "Выберите JSON, TXT или XLSX." });
        if(scope!="all"&&SafeName(scope)=="other"&&!ServiceLoadMonitor.KnownUnit(scope))
            return BadRequest(new{error="Неизвестная служба."});
        var at = DateTimeOffset.UtcNow;
        var maintenance = await InfrastructureMaintenanceController.ReadAsync(database, ct);
        var checks = new List<object?[]>();
        checks.AddRange(maintenance.Components.Select(c => Component("latest", c)));
        checks.AddRange(maintenance.History.Select(c => Component("host-history", c)));
        checks.AddRange(database.History().Select(Database));
        checks.AddRange(dependencies.Snapshot().Select(c => Peer("peer-latest", c)));
        checks.AddRange(dependencies.History().Select(c => Peer("peer-history", c)));
        checks.Add(["report", "worker", SafeState(maintenance.WorkerState), at, null, null,
            maintenance.Source is "host-file" or "host-socket" ? maintenance.Source : "no-report"]);
        var metadata = new List<object?[]>
        {
            new object?[] {"schemaVersion", 1}, new object?[] {"generatedUtc", at},
            new object?[] {"os", RuntimeInformation.OSDescription},
            new object?[] {"processors", Environment.ProcessorCount},
            new object?[] {"workerReportReceived", maintenance.Installed},
            new object?[] {"localSocketPresent", maintenance.SocketAvailable},
            new object?[] {"databaseProvider", Database(database.Snapshot)[6]},
            new object?[] {"scope", "Runtime diagnostics; bounded retained samples, not CI or raw system logs"},
            new object?[] {"privacy", "No credentials, URLs, node IDs, user identities, messages, raw installer output or raw journal"}
        };
        try
        {
            var update = OrchestraUpdateController.ReadStatus();
            metadata.Add(["installedRelease", SafeTag(update?.Current)]);
            metadata.Add(["candidateRelease", SafeTag(update?.Candidate?.Tag)]);
            metadata.Add(["updateState", SafeState(update?.Phase)]);
            metadata.Add(["maintenanceServiceState", SafeState(update?.Maintenance?.State)]);
            metadata.Add(["maintenanceServiceRelease", SafeTag(update?.Maintenance?.Release)]);
            metadata.Add(["maintenanceServiceReason", SafeReason(update?.Maintenance?.Reason)]);
            metadata.Add(["maintenanceServiceCheckedAt", update?.Maintenance?.CheckedAt]);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException)
        { metadata.Add(["updateState", "unreadable"]); }
        if (InfrastructureSetupController.DiagnosticRun() is { } setup)
            metadata.Add(["lastSetup", SafeName(setup.Component) + ": " + SafeState(setup.Status)]);
        else metadata.Add(["lastSetup", "no-retained-run"]);
        var rescue = OrchestraUpdateController.ReadRecovery();
        metadata.Add(["independentRecoveryState", SafeState(rescue?.State)]);
        metadata.Add(["independentRecoveryCheckedAt", rescue?.CheckedAt]);
        metadata.Add(["independentRecoveryReason", SafeReason(rescue?.Reason)]);
        var samples = telemetry.History();
        var links = new List<object?[]>();
        // Sequential aliases intentionally avoid exporting device names, identifiers and addresses.
        try
        {
            var i = 0;
            foreach (var node in network.Nodes().Take(2000))
            {
                var report = network.Report(node.Id);
                links.Add([++i, SafeName(node.Kind), node.Enabled, report?.Healthy.Contains(node.Kind) == true,
                    report?.Link?.LatencyMs, report?.Link?.Mbps, report?.Link?.MeasuredAt]);
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException)
        { metadata.Add(["linksState", "unreadable"]); }
        var units = await HostUnits(ct);
        metadata.Add(["hostUnitsState", units.Length == 0 ? "unavailable" : "received"]);
        var tables = new DiagnosticReport.Table[]
        {
            new("Summary", ["field","value"], metadata.ToArray()),
            new("Checks", ["source","component","state","checkedUtc","httpStatus","latencyMs","reasonOrProvider"], checks.ToArray()),
            new("Telemetry", ["atUtc","cpuPercent","memoryBytes","managedBytes","memoryLimitBytes","rxBytesPerSecond","txBytesPerSecond","diskFreeBytes","diskTotalBytes","uptimeSeconds","hostCpuPercent","hostMemoryUsedBytes","hostMemoryTotalBytes"],
                samples.Select(s => new object?[] {s.At,s.CpuPercent,s.MemoryBytes,s.ManagedBytes,s.MemoryLimitBytes,s.RxBytesPerSecond,s.TxBytesPerSecond,s.DiskFreeBytes,s.DiskTotalBytes,s.UptimeSeconds,s.HostCpuPercent,s.HostMemoryUsedBytes,s.HostMemoryTotalBytes}).ToArray()),
            new("Links", ["alias","kind","enabled","online","latencyMs","mbps","measuredUtc"], links.ToArray()),
            new("HostServices", ["unit","load","active","subState","result","exitStatus","restarts"], units)
        };
        var load=new DiagnosticReport.Table("ServiceLoad",["unit","atUtc","cpuPercentOfHost","memoryBytes","tasks","loadState","activeState","subState","type","result","lastCpuMilliseconds","lastPeakBytes","lastDurationMilliseconds","lastFinishedAt","measurement","lastResult"],
            serviceLoads.Read().Select(s=>new object?[]{s.Unit,s.At,s.CpuPercent,s.MemoryBytes,s.Tasks,s.LoadState,s.ActiveState,s.SubState,s.Type,s.Result,s.LastCpuMilliseconds,s.LastPeakBytes,s.LastDurationMilliseconds,s.LastFinishedAt,s.Measurement,s.LastResult}).ToArray());
        var events=new DiagnosticReport.Table("MaintenanceEvents",["atUtc","kind","phase","release","operation"],OrchestraUpdateController.ReadEvents().Select(e=>new object?[]{e.At,e.Kind,e.Phase,e.Release,e.Operation}).ToArray());
        tables=[..tables,load,events];
        if(scope!="all")
        {
            string[] matching=scope switch
            {
                "orchestra" or "auth"=>["mysticego-orchestra.service"],
                "docker"=>["docker.service","containerd.service"],
                "lmstudio"=>["mysticego-lmstudio.service","mysticego-default-model.service"],
                "voice"=>["mysticego-voice.service"],
                "database" or "postgres-service"=>["postgresql.service","postgresql@16-mysticego.service"],
                "worker"=>["mysticego-infrastructure-reconcile.service","mysticego-infrastructure-reconcile.timer","mysticego-local-setup.socket","mysticego-orchestra-updater.service","mysticego-orchestra-updater.timer","mysticego-maintenance-rescue.service","mysticego-maintenance-rescue.path"],
                _=>[scope]
            };
            tables=[
                new("Summary",["field","value"],[["schemaVersion",2],["generatedUtc",at],["scope",scope],["privacy","No credentials or raw logs"],["note","Unknown measurements are null; shared unit totals are not per-process values."]]),
                new("Checks",tables[1].Columns,checks.Where(r=>Equals(r[1],scope)).ToArray()),
                new("HostServices",tables[4].Columns,units.Where(r=>r[0] is string u&&matching.Contains(u)).ToArray()),
                new("ServiceLoad",load.Columns,load.Rows.Where(r=>r[0] is string u&&matching.Contains(u)).ToArray()),
                new("MaintenanceEvents",events.Columns,matching.Contains("mysticego-orchestra-updater.service")||matching.Contains("mysticego-orchestra.service")?events.Rows:[])
            ];
        }
        var content = DiagnosticReport.Encode(tables, format);
        var mime = format == "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : format == "json" ? "application/json; charset=utf-8" : "text/plain; charset=utf-8";
        return File(content, mime, "MysticEgo-diagnostics-" + scope + "-" + at.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture) + "Z." + format);
    }
}
