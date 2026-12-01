namespace MysticEgo.Distributed;

/// <summary>Cooperative cancellation for a single authorized MCP request.
/// No session ID supplied by the tool, no positive cache and no claim that
/// cancellation reverses already committed effects.</summary>
public static class McpLiveOperation
{
    public sealed record Outcome<T>(LiveSessionResult Authorization,T? Value);

    public static async Task<Outcome<T>> RunAsync<T>(Func<CancellationToken,Task<LiveSessionResult>> verify,
        Func<CancellationToken,Task<T>> execute,TimeSpan interval,CancellationToken ct)
    {
        if(interval<=TimeSpan.Zero||interval>TimeSpan.FromSeconds(15))
            throw new ArgumentOutOfRangeException(nameof(interval));
        using var stop=CancellationTokenSource.CreateLinkedTokenSource(ct);
        async Task<LiveSessionResult> Verify(CancellationToken token)
        {
            try{return await verify(token);}
            catch(OperationCanceledException) when(token.IsCancellationRequested){throw;}
            catch(Exception){return LiveSessionResult.Unavailable;}
        }
        var initial=await Verify(stop.Token);
        if(initial!=LiveSessionResult.Active)return new(initial,default);
        var revoked=new TaskCompletionSource<LiveSessionResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        async Task Monitor()
        {
            try
            {
                while(true)
                {
                    await Task.Delay(interval,stop.Token);
                    var result=await Verify(stop.Token);
                    if(result==LiveSessionResult.Active)continue;
                    revoked.TrySetResult(result);
                    await stop.CancelAsync();
                    return;
                }
            }
            catch(OperationCanceledException) when(stop.IsCancellationRequested){}
        }
        var monitor=Monitor();
        try
        {
            T value;
            try{value=await execute(stop.Token);}
            catch(OperationCanceledException) when(revoked.Task.IsCompletedSuccessfully)
            {return new(await revoked.Task,default);}
            if(revoked.Task.IsCompletedSuccessfully)return new(await revoked.Task,default);
            ct.ThrowIfCancellationRequested();
            // Stop the monitor and observe its final decision before the last check.
            // No monitor can publish a rejection after we decide to return the value.
            await stop.CancelAsync();
            await monitor;
            if(revoked.Task.IsCompletedSuccessfully)return new(await revoked.Task,default);
            var final=await Verify(ct);
            if(revoked.Task.IsCompletedSuccessfully)return new(await revoked.Task,default);
            return final==LiveSessionResult.Active?new(final,value):new(final,default);
        }
        finally
        {
            await stop.CancelAsync();
            await monitor;
        }
    }
}
