namespace Models.Commands.SignalR.Clients;

/// <summary>Connection-local cooperative cancellation. A disconnected generation
/// cannot start new work, and reopening cannot revive a previous lease.</summary>
public sealed class AgentExecutionEpoch
{
    private readonly object gate=new();
    private CancellationTokenSource? current;

    public void Open()
    {
        lock(gate)
            current??=new CancellationTokenSource();
    }

    public CancellationTokenSource? Acquire(CancellationToken stopping)
    {
        lock(gate)
            return current is null||stopping.IsCancellationRequested?null:
                CancellationTokenSource.CreateLinkedTokenSource(current.Token,stopping);
    }

    public void Close()
    {
        CancellationTokenSource? old;
        lock(gate){old=current;current=null;}
        if(old is null)return;
        try{old.Cancel();}
        finally{old.Dispose();}
    }
}
