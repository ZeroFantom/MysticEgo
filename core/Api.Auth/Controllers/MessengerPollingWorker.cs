using Models.Autorization.Services;
namespace Api.Auth.Controllers;

/// <summary>Optional outbound-only worker. One durable lease per bot; no webhook mutation or automatic message retries.</summary>
public sealed class MessengerPollingWorker(IConfiguration configuration,IServiceScopeFactory scopes,MessengerPollingClient client,TimeProvider clock,ILogger<MessengerPollingWorker> logger) : BackgroundService
{
    internal enum StepResult { Success, Inactive, Waiting, Resync, Conflict, Error }
    internal sealed class State
    {
        internal readonly Guid Owner=Guid.NewGuid();internal MessengerRealm? Realm;internal string? Token;internal VkPollingSession? Vk;internal bool ResetVk;
    }
    private (MessengerRealm Realm,string Token)? Settings(string provider)
    {
        var config=MessengerConfiguration.Read(configuration,provider);var token=configuration[MessengerConfiguration.Prefix(provider)+"AccessToken"];
        return config is { } current&&current.Secret is null&&MessengerPollingClient.ValidToken(current.Realm,token)?(current.Realm,token!):null;
    }
    private bool Current(string provider,State state)=>Settings(provider) is { } cfg&&cfg.Realm==state.Realm&&cfg.Token==state.Token;
    private async Task Release(State state)
    {
        if(state.Realm is not { } realm)return;
        try{using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(5));await using var scope=scopes.CreateAsyncScope();await scope.ServiceProvider.GetRequiredService<MessengerPollCursor>().Release(realm,state.Owner,timeout.Token);}
        catch(Exception){/* bounded lease expires; no credential/error payload logged */}
        state.Realm=null;state.Token=null;state.Vk=null;state.ResetVk=false;
    }
    internal async Task<StepResult> Step(string provider,State state,CancellationToken ct)
    {
        var cfg=Settings(provider);
        if(cfg is null){await Release(state);return StepResult.Inactive;}
        if(state.Realm!=cfg.Value.Realm||state.Token!=cfg.Value.Token){await Release(state);state.Realm=cfg.Value.Realm;state.Token=cfg.Value.Token;}
        var realm=cfg.Value.Realm;var token=cfg.Value.Token;
        await using var leaseScope=scopes.CreateAsyncScope();var checkpoints=leaseScope.ServiceProvider.GetRequiredService<MessengerPollCursor>();
        var checkpoint=await checkpoints.Claim(realm,state.Owner,ct);if(checkpoint is null)return StepResult.Waiting;
        var cursor=checkpoint.Cursor;MessengerPollBatch batch;
        if(provider=="vk")
        {
            if(state.Vk is null)
            {
                state.Vk=await client.OpenVk(realm,token,ct);if(state.Vk is null)return StepResult.Error;if(!Current(provider,state))return StepResult.Inactive;
                if(cursor is null||state.ResetVk){cursor=state.Vk.Cursor;if(!await checkpoints.Save(realm,state.Owner,cursor,ct))return StepResult.Waiting;state.ResetVk=false;}
            }
            if(cursor is null)return StepResult.Error;batch=await client.PollVk(state.Vk,cursor,ct);
        }
        else
        {
            // Old update_id offsets may become invalid after a week without updates; queued events expire in 24 h.
            if(cursor is not null&&(checkpoint.CursorUpdatedUtc is not { } advanced||advanced<clock.GetUtcNow().UtcDateTime.AddDays(-6)))
            {cursor=null;if(!await checkpoints.Save(realm,state.Owner,null,ct))return StepResult.Waiting;}
            batch=await client.PollTelegram(realm,token,cursor,configuration.GetValue<bool>("Messenger:GroupRp:Enabled"),ct);
        }
        if(!Current(provider,state))return StepResult.Inactive;
        switch(batch.Result)
        {
            case MessengerPollResult.RefreshKey: state.Vk=null;return StepResult.Resync;
            case MessengerPollResult.Restart: state.Vk=null;state.ResetVk=true;return StepResult.Resync;
            case MessengerPollResult.CursorLost: return await checkpoints.Save(realm,state.Owner,batch.Cursor,ct)?StepResult.Resync:StepResult.Waiting;
            case MessengerPollResult.Conflict: return StepResult.Conflict;
            case MessengerPollResult.Error: return StepResult.Error;
        }
        foreach(var update in batch.Updates)
        {
            if(!Current(provider,state)||!await checkpoints.Renew(realm,state.Owner,ct))return StepResult.Waiting;
            await using var scope=scopes.CreateAsyncScope();await scope.ServiceProvider.GetRequiredService<MessengerDispatch>().Process(update,ct);
        }
        // Failed DB/dispatch or lease loss leaves the old cursor. Replay uses existing durable receipts and consent checks.
        if(!Current(provider,state))return StepResult.Inactive;
        return await checkpoints.Save(realm,state.Owner,batch.Cursor,ct)?StepResult.Success:StepResult.Waiting;
    }
    protected override Task ExecuteAsync(CancellationToken stoppingToken)=>Task.WhenAll(Run("vk",stoppingToken),Run("telegram",stoppingToken));
    private async Task Run(string provider,CancellationToken ct)
    {
        var state=new State();var failures=0;
        try
        {
            while(!ct.IsCancellationRequested)
            {
                StepResult step;try{step=await Step(provider,state,ct);}catch(OperationCanceledException) when(ct.IsCancellationRequested){break;}catch(Exception){step=StepResult.Error;}
                if(step is StepResult.Error or StepResult.Conflict or StepResult.Resync)
                {
                    failures=Math.Min(failures+1,6);
                    // A server can move independently of an explicit failed=2. Refresh only the key/server, preserving committed cursor.
                    if(provider=="vk"&&step==StepResult.Error&&failures>=3)state.Vk=null;
                    if(failures is 1 or 6)logger.LogWarning("Messenger polling {Provider}: {State}; retry with backoff.",provider,step);
                }
                else failures=0;
                var delay=step switch{StepResult.Success=>500,StepResult.Inactive or StepResult.Waiting=>5000,_=>Math.Min(60000,1000*(1<<failures))};
                await Task.Delay(delay+Random.Shared.Next(250,1000),ct);
            }
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){}
        finally{await Release(state);}
    }
}
