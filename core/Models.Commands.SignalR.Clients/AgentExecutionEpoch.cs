namespace Models.Commands.SignalR.Clients;

/// <summary>Connection-local cooperative cancellation. Execution IDs are single-use
/// within a generation, including cancellation received before dispatch.</summary>
public sealed class AgentExecutionEpoch
{
    private readonly object gate=new();
    private CancellationTokenSource? current;
    private readonly Dictionary<Guid,CommandLease> active=new();
    private readonly HashSet<Guid> seen=new();
    public const int MaxExecutionIds=65536;

    public void Open()
    {
        lock(gate)current??=new CancellationTokenSource();
    }

    public CancellationTokenSource? Acquire(CancellationToken stopping)
    {
        lock(gate)
            return current is null||stopping.IsCancellationRequested?null:
                CancellationTokenSource.CreateLinkedTokenSource(current.Token,stopping);
    }

    public CommandLease? Acquire(Guid executionId,CancellationToken stopping)
    {
        lock(gate)
        {
            if(current is null||stopping.IsCancellationRequested||executionId==Guid.Empty||
                seen.Count>=MaxExecutionIds||!seen.Add(executionId))return null;
            var lease=new CommandLease(this,executionId,
                CancellationTokenSource.CreateLinkedTokenSource(current.Token,stopping));
            active.Add(executionId,lease);
            return lease;
        }
    }

    public bool Cancel(Guid executionId)
    {
        CommandLease? lease;
        lock(gate)
        {
            if(current is null||executionId==Guid.Empty)return false;
            if(!active.TryGetValue(executionId,out lease))
            {
                // A tombstone prevents reordered cancellation from becoming a late start.
                // At capacity, all new execution IDs already fail closed.
                if(seen.Count<MaxExecutionIds)seen.Add(executionId);
                return false;
            }
        }
        lease.Cancel();
        return true;
    }

    private void Remove(Guid id,CommandLease lease)
    {
        lock(gate)
            if(active.TryGetValue(id,out var found)&&ReferenceEquals(found,lease))active.Remove(id);
    }

    public void Close()
    {
        CancellationTokenSource? old;
        lock(gate){old=current;current=null;active.Clear();seen.Clear();}
        if(old is null)return;
        try{old.Cancel();}
        catch(AggregateException){/* Cancellation is set even if a callback fails. */}
        finally{old.Dispose();}
    }

    public sealed class CommandLease:IDisposable
    {
        private readonly object gate=new();
        private readonly AgentExecutionEpoch owner;
        private readonly Guid id;
        private readonly CancellationTokenSource source;
        private bool disposed;
        internal CommandLease(AgentExecutionEpoch owner,Guid id,CancellationTokenSource source)
        {this.owner=owner;this.id=id;this.source=source;Token=source.Token;}
        public CancellationToken Token{get;}
        public bool IsCancellationRequested=>Token.IsCancellationRequested;
        public void CancelAfter(TimeSpan timeout)
        {lock(gate){if(!disposed)source.CancelAfter(timeout);}}
        internal void Cancel()
        {
            lock(gate)
            {
                if(disposed)return;
                try{source.Cancel();}
                catch(AggregateException){/* Cancellation remains requested. */}
            }
        }
        public void Dispose()
        {
            owner.Remove(id,this);
            lock(gate){if(disposed)return;disposed=true;source.Dispose();}
        }
    }
}
