using System.Collections.Concurrent;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;

namespace Models.Commands.SignalR.Hub;

public sealed class ExecutionRoutingException : Exception
{
    public CommandId CommandId { get; }

    public ExecutionRoutingException(CommandId commandId, string message)
        : base(message) => CommandId = commandId;
}

// Optional authoritative admission before dispatch. Not a grant and not a connection lease.
public interface IExecutionAdmission
{
    Task<bool> AllowAsync(Guid clientId,CancellationToken ct);
}

// Internal trusted dispatch admission, not a public caller API.
public interface IExecutionDispatchGate
{
    Task<bool> RegisterAsync(Guid clientId,Guid executionId,CancellationToken ct);
    Task<bool> RegisterBoundAsync(Guid clientId,Guid executionId,string digest,CancellationToken ct)
        =>Task.FromResult(false);
}

// Server-side result invalidation only: does not promise that remote side effects have stopped.
public interface IExecutionRevocation
{
    int RevokeConnection(string connectionId);
}

public sealed class ExecutionDispatcher<THub> : IExecutionDispatcher,IExecutionRevocation
    where THub : Hub<IAgentClient>
{
    private readonly IHubContext<THub, IAgentClient> _hub;
    private readonly IClientRegistry _registry;
    private readonly ICapabilityStore _capabilities;
    private readonly ILogger<ExecutionDispatcher<THub>> _log;
    private readonly IExecutionAdmission? _admission;
    private readonly IExecutionDispatchGate? _dispatchGate;

    // ExecutionId → (tcs, progress)
    private sealed record Pending(Guid ClientId,string ConnectionId,CommandId CommandId,
        TaskCompletionSource<CommandExecutionResult> Tcs,IProgress<CommandProgress>? Progress);
    private readonly ConcurrentDictionary<Guid,Pending> _pending = new();

    private bool RemoveOwned(Guid executionId,Pending pending)=>
        ((ICollection<KeyValuePair<Guid,Pending>>)_pending).Remove(new(executionId,pending));

    public int PendingCount => _pending.Count;

    public ExecutionDispatcher(
        IHubContext<THub, IAgentClient> hub,
        IClientRegistry registry,
        ICapabilityStore capabilities,
        ILogger<ExecutionDispatcher<THub>> log,IExecutionAdmission? admission=null,IExecutionDispatchGate? dispatchGate=null)
    {
        _hub = hub;
        _registry = registry;
        _capabilities = capabilities;
        _log = log;
        _admission = admission;
        _dispatchGate=dispatchGate;
        if(dispatchGate is not null&&admission is null)
            throw new InvalidOperationException("Independent dispatch gate requires current peer admission.");
    }

    public async Task<CommandExecutionResult> DispatchAsync(
        Guid clientId,
        CommandExecutionRequest request,
        TimeSpan timeout,
        IProgress<CommandProgress>? progress = null,
        CancellationToken ct = default)
    {
        if (request is null)
            return CommandExecutionResult.Fail(
                Guid.Empty, default, "invalid_request", "Request is null.", TimeSpan.Zero);

        if (clientId==Guid.Empty||request.ExecutionId==Guid.Empty||request.CommandId.IsEmpty)
            return Failure(request,"invalid_request","Target, ExecutionId and CommandId are required.");
        string? digest=null;
        if(_dispatchGate is not null)
        {
            try
            {
                request=ExecutionRequestBinding.Freeze(request);
                digest=ExecutionRequestBinding.Digest(request);
            }
            catch(Exception)
            {return Failure(request,"invalid_request","Command cannot be represented in the bound dispatch format.");}
        }
        // Check the current authoritative relationship even if an old SignalR connection is still registered.
        if(_admission is not null&&!await _admission.AllowAsync(clientId,ct).ConfigureAwait(false))
            return Failure(request,"peer_access_denied","Current peer authorization required.");
        ct.ThrowIfCancellationRequested();

        var client = await _registry.GetByIdAsync(clientId, ct).ConfigureAwait(false);

        if (client is null)
            return Failure(request, "client_not_found", $"Клиент {clientId} не найден.");

        if (!client.Online || string.IsNullOrEmpty(client.ConnectionId))
            return Failure(request, "client_offline", $"Клиент {clientId} offline.");

        var tcs = new TaskCompletionSource<CommandExecutionResult>(
            TaskCreationOptions.RunContinuationsAsynchronously);

        var pending=new Pending(clientId,client.ConnectionId,request.CommandId,tcs,progress);
        if (!_pending.TryAdd(request.ExecutionId,pending))
            return Failure(request, "duplicate_execution",
                $"ExecutionId {request.ExecutionId} уже выполняется.");

        try
        {
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(timeout);

            using var reg = timeoutCts.Token.Register(() =>
            {
                if(RemoveOwned(request.ExecutionId,pending))
                {
                    tcs.TrySetResult(Failure(request,ct.IsCancellationRequested?"caller_cancelled":"timeout",
                        "Server stopped waiting; remote cancellation requested, outcome unknown."));
                    _=RequestCancellationAsync(pending.ConnectionId,request.ExecutionId);
                }
            });

            try
            {
                if(!tcs.Task.IsCompleted&&_dispatchGate is not null)
                {
                    if(!await _dispatchGate.RegisterBoundAsync(clientId,request.ExecutionId,digest!,timeoutCts.Token).ConfigureAwait(false))
                    {
                        if(RemoveOwned(request.ExecutionId,pending))
                            tcs.TrySetResult(Failure(request,"dispatch_not_authorized","Independent dispatch admission denied."));
                    }
                }
                if(!tcs.Task.IsCompleted)
                {
                    timeoutCts.Token.ThrowIfCancellationRequested();
                    var send=_hub.Clients.Client(client.ConnectionId).ExecuteCommand(request);
                    // A client-result invocation may stay open even after the dispatcher result is revoked.
                    if(await Task.WhenAny(send,tcs.Task).ConfigureAwait(false)==send)
                        await send.ConfigureAwait(false); // Preserve separate ReportExecution result contract.
                    else
                        _=ObserveLateSend(send);
                }
            }
            catch(Exception)
            {
                if(RemoveOwned(request.ExecutionId,pending))
                {
                    _log.LogWarning("command.dispatch.transport-failed");
                    tcs.TrySetResult(Failure(request,"send_failed","Transport failed; remote execution outcome unknown."));
                    _=RequestCancellationAsync(pending.ConnectionId,request.ExecutionId);
                }
            }

            return await tcs.Task.ConfigureAwait(false);
        }
        finally { RemoveOwned(request.ExecutionId,pending); }
    }

    private async Task RequestCancellationAsync(string connectionId,Guid executionId)
    {
        try
        {
            // Use the immutable originating connection, never a current client registry lookup.
            var target=_hub.Clients.Client(connectionId);
            var send=target.CancelExecutionConfirmed(executionId);
            ExecutionCancellationReceipt receipt;
            try{receipt=await send.WaitAsync(TimeSpan.FromSeconds(3)).ConfigureAwait(false);}
            catch(TimeoutException){_=ObserveLateSend(send);throw;}
            if(receipt is null||receipt.ExecutionId!=executionId||!Enum.IsDefined(receipt.State)||
                receipt.State==ExecutionCancellationState.Unavailable)
            {
                _log.LogWarning("command.cancel.ack-unconfirmed");
                return;
            }
            // Never promote the original unknown command outcome to stopped or successful.
            _log.LogInformation("command.cancel.receiver-ack {State}",receipt.State);
        }
        catch(Exception){_log.LogWarning("command.cancel.delivery-unconfirmed");}
    }

    private static async Task ObserveLateSend(Task send)
    {
        try{await send.ConfigureAwait(false);}catch(Exception){/* Outcome already finalized; no raw transport error. */}
    }

    public async Task<CommandExecutionResult> DispatchToAnyAsync(
        CommandExecutionRequest request,
        TimeSpan timeout,
        IProgress<CommandProgress>? progress = null,
        CancellationToken ct = default)
    {
        if (request is null)
            return CommandExecutionResult.Fail(
                Guid.Empty, default, "invalid_request", "Request is null.", TimeSpan.Zero);

        var client = await _capabilities.FindClientAsync(request.CommandId, ct)
            .ConfigureAwait(false);

        if (client is null)
            throw new ExecutionRoutingException(
                request.CommandId,
                $"Нет онлайн-клиента, умеющего '{request.CommandId.Value}'.");

        return await DispatchAsync(client.ClientId, request, timeout, progress, ct)
            .ConfigureAwait(false);
    }

    public int RevokeConnection(string connectionId)
    {
        var count=0;
        foreach(var entry in _pending)
        {
            if(entry.Value.ConnectionId!=connectionId)continue;
            // Atomic key AND value removal prevents a replacement execution from being removed.
            if(!RemoveOwned(entry.Key,entry.Value))continue;
            entry.Value.Tcs.TrySetResult(CommandExecutionResult.Fail(entry.Key,entry.Value.CommandId,
                "peer_connection_revoked","Peer connection no longer authorized; execution outcome unknown.",TimeSpan.Zero));
            _=RequestCancellationAsync(entry.Value.ConnectionId,entry.Key);
            count++;
        }
        return count;
    }

    public bool CompleteFrom(Guid clientId, string connectionId, CommandExecutionResult result)
    {
        if (result is null || result.ExecutionId == Guid.Empty) return false;
        if (!_pending.TryGetValue(result.ExecutionId, out var p) ||
            p.ClientId != clientId ||
            p.ConnectionId != connectionId ||
            p.CommandId != result.CommandId) return false;
        if (!RemoveOwned(result.ExecutionId,p)) return false;
        p.Tcs.TrySetResult(result);
        return true;
    }

    public bool ReportFrom(Guid clientId, string connectionId, CommandProgress progress)
    {
        if (progress is null || progress.ExecutionId == Guid.Empty) return false;
        if (!_pending.TryGetValue(progress.ExecutionId, out var p) ||
            p.ClientId != clientId || p.ConnectionId != connectionId) return false;
        try { p.Progress?.Report(progress); }
        catch (Exception ex)
        {
            _log.LogDebug(ex, "Ошибка IProgress.Report для {ExecutionId}", progress.ExecutionId);
        }
        return true;
    }

    private static CommandExecutionResult Failure(
        CommandExecutionRequest request, string code, string message)
        => CommandExecutionResult.Fail(
            request.ExecutionId, request.CommandId, code, message, TimeSpan.Zero);
}