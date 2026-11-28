using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace MysticEgo.Soul;

internal enum NpcQuestRewardResult { Unavailable, Granted, AlreadyGranted }

/// <summary>Immutable v1 reward policy. Do not change the value for historical receipts;
/// introduce a versioned receipt format for future reward types. No separate XP balance.</summary>
public static class NpcQuestProgression
{
    public const int MaxReceipts=1024;
    public const int VisitExperience=40; // GameProgress.ExperienceFor(1), frozen for v1.
    public static int Experience(SoulRecord soul)
    {
        var receipts=soul.NpcVisitRewardReceipts;
        if(receipts is null||receipts.Count>MaxReceipts||receipts.Any(id=>id==Guid.Empty)||
            receipts.Distinct().Count()!=receipts.Count)throw new InvalidDataException("Invalid quest reward receipts.");
        return receipts.Count*VisitExperience;
    }
}

/// <summary>Internal reconciliation of durable completed quests into the canonical soul record.
/// Completed quest rows are retained by the authority store and act as the recovery source.
/// Exactly one process must own writes to the configured SoulEngine directory, as with other
/// existing SoulEngine writes. No general-purpose grant endpoint or provider identity.</summary>
public sealed class NpcQuestRewardReconciler(WorldAuthorityStore authority,SoulEngine souls,TimeProvider clock)
{
    private readonly SemaphoreSlim gate=new(1,1);
    private Guid? cursor;

    public async Task<int> RunOnce(CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try
        {
            var state=authority.Current();
            // Completed results remain earned after movement or expiry of the live snapshot.
            // Validate the persisted canonical state, but do not require current presence.
            if(state is null||WorldPresenceFeedReader.Validate(state.Feed.Snapshot,clock) is null)return 0;
            var snapshot=state.Feed.Snapshot;
            var receipts=snapshot.NpcRelationshipReceipts.ToHashSet();
            var completed=snapshot.NpcVisitQuests.Where(q=>q.State==NpcQuestState.Completed&&receipts.Contains(q.Id))
                .Select(q=>(Id:q.Id,Account:q.AccountId))
                .Concat(snapshot.CollectiveQuests.Where(q=>q.State==CollectiveQuestState.Completed)
                    .SelectMany(q=>q.Members.Where(m=>m.Accepted&&m.Contributed&&receipts.Contains(m.RewardId))
                        .Select(m=>(Id:m.RewardId,Account:m.AccountId))))
                .OrderBy(q=>q.Id).ToArray();
            if(completed.Length==0){cursor=null;return 0;}
            var start=cursor is Guid after?Array.FindIndex(completed,q=>q.Id.CompareTo(after)>0):0;
            if(start<0)start=0;
            var count=0;
            // Rotate even when a soul is absent/corrupt, preventing one account blocking the rest.
            for(var i=0;i<Math.Min(16,completed.Length);i++)
            {
                ct.ThrowIfCancellationRequested();
                var quest=completed[(start+i)%completed.Length];
                try
                {
                    if(await souls.GrantVerifiedQuestReceipt(quest.Account,quest.Id,ct)==NpcQuestRewardResult.Granted)count++;
                }
                catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or System.Text.Json.JsonException or InvalidOperationException)
                {
                    // Leave canonical completion untouched. Another reconciliation can retry.
                    // No private quest text, owner ID or storage path in logs.
                }
                cursor=quest.Id;
            }
            return count;
        }
        finally{gate.Release();}
    }
}

/// <summary>Opt-in local reconciliation loop; does not start simulation or issue new quests.</summary>
public sealed class NpcQuestRewardWorker(NpcQuestRewardReconciler reconciler,ILogger<NpcQuestRewardWorker> logger):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer=new PeriodicTimer(TimeSpan.FromSeconds(5));
        try
        {
            while(await timer.WaitForNextTickAsync(stoppingToken))
            {
                try{await reconciler.RunOnce(stoppingToken);}
                catch(Exception ex) when(ex is Microsoft.Data.Sqlite.SqliteException or IOException or UnauthorizedAccessException or
                    System.Text.Json.JsonException or ArgumentException or InvalidOperationException or NullReferenceException)
                {logger.LogWarning("NPC quest reward reconciliation unavailable; no completion record removed.");}
            }
        }
        catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested){}
    }
}
