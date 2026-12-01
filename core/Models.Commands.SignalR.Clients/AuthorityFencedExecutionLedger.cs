namespace Models.Commands.SignalR.Clients;

/// <summary>Independent authority must atomically consume an ID for this fixed installation.
/// No positive cache, no release, no implicit provisioning. The authority must never be
/// restored together with the local execution database.</summary>
public interface IExecutionReservationAuthority
{
    Task<bool> TryConsumeAsync(Guid executionId,CancellationToken ct);
}

/// <summary>Trusted composition pilot; the authority is required for every start.
/// Local state remains useful for diagnostics but is not sufficient to authorize execution.</summary>
public sealed class AuthorityFencedExecutionLedger(
    IExecutionLifecycleLedger local,IExecutionReservationAuthority authority):IExecutionLifecycleLedger
{
    public Task<bool> TryReserveAsync(Guid executionId,CancellationToken ct)
        =>local.TryReserveAsync(executionId,ct);

    public async Task<bool> TryStartAsync(Guid executionId,CancellationToken ct)
    {
        if(executionId==Guid.Empty)return false;
        ct.ThrowIfCancellationRequested();
        // Consume before local start. A failure at either boundary permanently
        // burns the ID; retrying an uncertain distributed outcome is unsafe.
        if(!await authority.TryConsumeAsync(executionId,ct))return false;
        ct.ThrowIfCancellationRequested();
        return await local.TryStartAsync(executionId,ct);
    }

    public Task RecordOutcomeAsync(Guid executionId,ExecutionLedgerOutcome outcome,CancellationToken ct)
        =>local.RecordOutcomeAsync(executionId,outcome,ct);

    public async Task RecordCancellationAsync(Guid executionId,bool activeLease,CancellationToken ct)
    {
        if(executionId==Guid.Empty)throw new ArgumentException("Execution ID required.");
        // Prevent a rollback from resurrecting an early cancelled ID as well.
        // Consume is idempotent for cancellation, not for granting a start.
        await authority.TryConsumeAsync(executionId,ct);
        await local.RecordCancellationAsync(executionId,activeLease,ct);
    }
}
