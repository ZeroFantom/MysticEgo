using System.Threading.Channels;
using Microsoft.Extensions.Hosting;

namespace MysticEgo.Soul;

public sealed record SimulationBatchResult(bool Applied,long Revision);

/// <summary>Single trusted in-process simulation host. No public endpoint, model tool or
/// player event producer. Producers must authenticate/authorize events before Submit.
/// Queue is bounded and volatile; accepted work is acknowledged only after durable CAS.
/// Heartbeats never reanimate a stale or externally modified snapshot.</summary>
public sealed class WorldSimulationHost(WorldAuthorityStore store,WorldSimulationCore core,TimeProvider clock,NpcRoutinePlanner? routines=null,NpcInitiativePlanner? initiatives=null)
    : BackgroundService
{
    private sealed record Batch(long Expected,WorldSimulationEvent[] Events,TaskCompletionSource<SimulationBatchResult> Completion,bool RequireLive);
    private readonly Channel<Batch> queue=Channel.CreateBounded<Batch>(new BoundedChannelOptions(128)
    {SingleReader=true,SingleWriter=false,FullMode=BoundedChannelFullMode.Wait});
    private readonly System.Collections.Concurrent.ConcurrentDictionary<Guid,byte> playerPending=new();
    private long activeRevision;
    private int accepting;
    public bool Running=>Volatile.Read(ref accepting)==1;
    public long ActiveRevision=>Interlocked.Read(ref activeRevision);

    /// <summary>Once queued, cancellation of the caller does not cancel the batch.
    /// Caller must reconcile uncertain results from durable revision; never blindly replay.</summary>
    public Task<SimulationBatchResult> Submit(long expected,IReadOnlyList<WorldSimulationEvent> events)=>Enqueue(expected,events,false);

    private Task<SimulationBatchResult> Enqueue(long expected,IReadOnlyList<WorldSimulationEvent> events,bool requireLive)
    {
        if(!Running||expected<0||events is null||events.Count is <1 or >64)
            return Task.FromResult(new SimulationBatchResult(false,ActiveRevision));
        // Copy mutable NPC knowledge before crossing threads.
        var copy=events.Select(e=>e switch
        {
            SpawnWorldNpc npc when npc.Profile?.KnownFacts is { } facts=>
                npc with {Profile=npc.Profile with {KnownFacts=Array.AsReadOnly(facts.ToArray())}},
            OfferCollectiveQuest invite when invite.Members is {Count:>=2 and <=8} members=>
                invite with {Members=Array.AsReadOnly(members.ToArray())},
            OfferCollectiveQuest invite=>invite with {Members=[]},
            _=>e
        }).ToArray();
        var completion=new TaskCompletionSource<SimulationBatchResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        if(!queue.Writer.TryWrite(new(expected,copy,completion,requireLive)))
            completion.TrySetResult(new(false,ActiveRevision));
        return completion.Task;
    }

    /// <summary>Authenticated human account only. No client actor, player, world or reward
    /// selection. The core checks ownership and the exact live quest again when applying.</summary>
    public async Task<SimulationBatchResult> SubmitPlayerQuest(Guid account,long expected,Guid questId,string kind,string action)
    {
        if(account==Guid.Empty||questId==Guid.Empty||expected<=0||!Running||ActiveRevision!=expected)
            return new(false,ActiveRevision);
        WorldSimulationEvent? e=(kind,action) switch
        {
            ("individual","accept")=>new AcceptNpcVisitQuest(questId,account),
            ("individual","complete")=>new CompleteNpcVisitQuest(questId,account),
            ("individual","cancel")=>new CancelNpcVisitQuest(questId,account),
            ("collective","accept")=>new AcceptCollectiveQuest(questId,account),
            ("collective","complete")=>new CompleteCollectiveQuest(questId,account),
            ("collective","cancel")=>new CancelCollectiveQuest(questId,account),
            _=>null
        };
        if(e is null||playerPending.Count>=128||!playerPending.TryAdd(account,0))return new(false,ActiveRevision);
        try{return await Enqueue(expected,[e],true);}
        finally{playerPending.TryRemove(account,out _);}
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // One host instance per private authority DB. External writers are not supported.
        // No heartbeat until an explicitly authorized batch has succeeded in this process.
        Volatile.Write(ref accepting,1);
        try
        {
            using var timer=new PeriodicTimer(TimeSpan.FromSeconds(3),clock);
            while(await timer.WaitForNextTickAsync(stoppingToken))
            {
                // Bound work per tick; keep time from starving under a large queue.
                for(int i=0;i<16&&queue.Reader.TryRead(out var batch);i++)
                {
                    if(stoppingToken.IsCancellationRequested)
                    {batch.Completion.TrySetResult(new(false,ActiveRevision));break;}
                    try
                    {
                        if(batch.RequireLive)
                        {
                            var current=store.Current();var now=clock.GetUtcNow();
                            if(ActiveRevision!=batch.Expected||current is null||current.Revision!=batch.Expected||
                                current.Feed.PublishedUtc<=now.AddSeconds(-15)||current.Feed.PublishedUtc>now.AddSeconds(2))
                            {batch.Completion.TrySetResult(new(false,ActiveRevision));continue;}
                        }
                        var ok=core.Apply(batch.Expected,batch.Events,out var revision);
                        if(ok)Interlocked.Exchange(ref activeRevision,revision);
                        else if(ActiveRevision!=revision)Interlocked.Exchange(ref activeRevision,0);
                        batch.Completion.TrySetResult(new(ok,revision));
                    }
                    catch(Exception ex) when(ex is Microsoft.Data.Sqlite.SqliteException or IOException or
                        UnauthorizedAccessException or System.Text.Json.JsonException or ArgumentException or
                        InvalidOperationException or NullReferenceException or OverflowException)
                    {
                        Interlocked.Exchange(ref activeRevision,0);
                        batch.Completion.TrySetResult(new(false,0));
                    }
                }
                if(ActiveRevision<=0)continue;
                try
                {
                    if(stoppingToken.IsCancellationRequested)break;
                    var expected=ActiveRevision;
                    if(!store.TryTick(expected)){Interlocked.Exchange(ref activeRevision,0);continue;}
                    if(!core.RefreshEvents(expected,out var eventRevision)){Interlocked.Exchange(ref activeRevision,0);continue;}
                    Interlocked.Exchange(ref activeRevision,eventRevision);
                    expected=eventRevision;
                    if(routines is null&&initiatives is null)continue;
                    var state=store.Current();
                    if(state is null||state.Revision!=expected||
                        state.Feed.PublishedUtc<=clock.GetUtcNow().AddSeconds(-15)||
                        state.Feed.PublishedUtc>clock.GetUtcNow().AddSeconds(2))
                    {Interlocked.Exchange(ref activeRevision,0);continue;}
                    var moves=routines?.Plan(state.Feed.Snapshot,state.Feed.SimulationTick)??[];
                    if(moves.Count>0)
                    {
                        if(core.Apply(expected,moves,out var next))Interlocked.Exchange(ref activeRevision,next);
                        else Interlocked.Exchange(ref activeRevision,0);
                    }
                    if(!stoppingToken.IsCancellationRequested&&ActiveRevision>0)initiatives?.Step(store,ActiveRevision);
                }
                catch(Exception ex) when(ex is Microsoft.Data.Sqlite.SqliteException or IOException or
                    UnauthorizedAccessException or System.Text.Json.JsonException or ArgumentException or
                    InvalidOperationException or NullReferenceException or OverflowException)
                {Interlocked.Exchange(ref activeRevision,0);}
            }
        }
        catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested){}
        finally
        {
            Volatile.Write(ref accepting,0);
            Interlocked.Exchange(ref activeRevision,0);
            queue.Writer.TryComplete();
            while(queue.Reader.TryRead(out var pending))pending.Completion.TrySetResult(new(false,0));
        }
    }
}
