namespace Models.Commands.SignalR.Clients;

/// <summary>Atomically reserve a command ID before invoking any effect.
/// True means the reservation committed durably; false means already reserved.
/// Any storage exception must deny execution. Never release an uncertain reservation.</summary>
public interface IExecutionReplayLedger
{
    Task<bool> TryReserveAsync(Guid executionId,CancellationToken ct);
}

public enum ExecutionLedgerOutcome { ReturnedSuccess, ReturnedFailure, ReturnedAfterCancellation, Unknown }

public interface IExecutionLifecycleLedger:IExecutionReplayLedger
{
    Task<bool> TryStartAsync(Guid executionId,CancellationToken ct);
    Task RecordOutcomeAsync(Guid executionId,ExecutionLedgerOutcome outcome,CancellationToken ct);
    Task RecordCancellationAsync(Guid executionId,bool activeLease,CancellationToken ct);
}
