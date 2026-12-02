namespace Models.Commands.SignalR;

// An acknowledgement is a receiver statement, not a proof of process termination.
public enum ExecutionCancellationState
{
    Unavailable=0,
    Requested=1,
    StartBlocked=2,
    AlreadySeen=3,
    CapacityBlocked=4
}

public sealed record ExecutionCancellationReceipt(Guid ExecutionId,ExecutionCancellationState State);
