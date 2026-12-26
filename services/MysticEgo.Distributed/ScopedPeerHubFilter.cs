using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Models.Commands.SignalR.Hub;

namespace MysticEgo.Distributed;

// Scoped-mode device connection gate. Never accepts an identity supplied as a method argument.
public sealed class ScopedPeerHubFilter(IExecutionAdmission admission,IExecutionDispatcher dispatcher,
    IHostApplicationLifetime lifetime,ILogger<ScopedPeerHubFilter> logger,
    IConfiguration? config=null):IHubFilter
{
    private static readonly object WatchKey=new();
    private sealed record Watch(CancellationTokenSource Stop,Task Loop);

    public static bool TryIdentity(System.Security.Claims.ClaimsPrincipal? principal,out Guid id)
    {
        id=Guid.Empty;
        if(principal?.Identity?.IsAuthenticated!=true)return false;
        var types=principal.FindAll("token_use").ToArray();
        var ids=principal.FindAll("identity_id").ToArray();
        return types.Length==1&&types[0].Value=="device"&&ids.Length==1&&
            Guid.TryParse(ids[0].Value,out id)&&id!=Guid.Empty;
    }

    private async Task<bool> Allowed(HubCallerContext context,CancellationToken ct)
    {
        if(ct.IsCancellationRequested||!TryIdentity(context.User,out var id))return false;
        try
        {
            if(config?.GetValue<bool>("Node:RequireLiveDeviceValidation")==true)
            {
                var http=context.GetHttpContext();
                var kinds=context.User!.FindAll("identity_kind").ToArray();
                if(http is null||kinds.Length!=1||
                    await LiveDeviceBoundary.CheckRequiredAsync(http,id,kinds[0].Value,
                        config["Node:AuthUrl"]??"",ct)!=LiveSessionResult.Active)
                    return false;
            }
            return await admission.AllowAsync(id,ct)&&!ct.IsCancellationRequested;
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){return false;}
        catch(Exception)
        {
            // Fixed diagnostic only; no token, endpoint response or identity material.
            logger.LogWarning("peer.connection.validation-failed");
            return false;
        }
    }

    private void Revoke(HubCallerContext context)
    {
        try
        {
            if(dispatcher is IExecutionRevocation revocation)
                revocation.RevokeConnection(context.ConnectionId);
        }
        finally{context.Abort();}
    }

    private async Task Require(HubCallerContext context)
    {
        using var deadline=CancellationTokenSource.CreateLinkedTokenSource(context.ConnectionAborted,lifetime.ApplicationStopping);
        deadline.CancelAfter(TimeSpan.FromSeconds(10));
        if(await Allowed(context,deadline.Token))return;
        Revoke(context);
        throw new HubException("Current peer authorization required.");
    }

    public async Task OnConnectedAsync(HubLifetimeContext context,Func<HubLifetimeContext,Task> next)
    {
        await Require(context.Context);
        await next(context);
        var caller=context.Context;
        if(caller.ConnectionAborted.IsCancellationRequested)return;
        var stop=CancellationTokenSource.CreateLinkedTokenSource(caller.ConnectionAborted,lifetime.ApplicationStopping);
        caller.Items[WatchKey]=new Watch(stop,Monitor(caller,stop.Token));
    }

    public async ValueTask<object?> InvokeMethodAsync(HubInvocationContext context,
        Func<HubInvocationContext,ValueTask<object?>> next)
    {
        await Require(context.Context);
        var result=await next(context);
        // Admission can change while a method awaits I/O. The idle monitor
        // alone cannot guard replies that complete between two checks.
        if(result is not null)await Require(context.Context);
        return result;
    }

    private async Task Monitor(HubCallerContext context,CancellationToken stop)
    {
        try
        {
            while(!stop.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromSeconds(15),stop);
                using var deadline=CancellationTokenSource.CreateLinkedTokenSource(stop);
                deadline.CancelAfter(TimeSpan.FromSeconds(10));
                if(await Allowed(context,deadline.Token))continue;
                if(!stop.IsCancellationRequested)Revoke(context);
                return;
            }
        }
        catch(OperationCanceledException) when(stop.IsCancellationRequested){}
        catch(Exception)
        {
            logger.LogWarning("peer.connection.monitor-failed");
            if(!stop.IsCancellationRequested)Revoke(context);
        }
    }

    public async Task OnDisconnectedAsync(HubLifetimeContext context,Exception? exception,
        Func<HubLifetimeContext,Exception?,Task> next)
    {
        try
        {
            if(context.Context.Items.TryGetValue(WatchKey,out var value)&&value is Watch watch)
            {
                context.Context.Items.Remove(WatchKey);
                try{watch.Stop.Cancel();await watch.Loop;}
                finally{watch.Stop.Dispose();}
            }
        }
        finally
        {
            if(dispatcher is IExecutionRevocation revocation)
                revocation.RevokeConnection(context.Context.ConnectionId);
            await next(context,exception);
        }
    }
}
