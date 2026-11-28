namespace MysticEgo.Soul;

public sealed record PlayerQuestView(string Title,string State,string Kind,int? Contributions,int? Members,bool? Contributed)
{
    public Guid QuestId {get;init;}
    public IReadOnlyList<string> Actions {get;init;}=[];
}
public sealed record PlayerWorldEventView(string Title,string Phase);
public sealed record PlayerWorldJourney(string? Era,long Tick,long Revision,IReadOnlyList<PlayerQuestView> Quests,
    IReadOnlyList<PlayerWorldEventView> Events,IReadOnlyList<WorldChronicleEntry> Chronicle);

internal static class PlayerWorldJourneyProjection
{
    internal static PlayerWorldJourney? Project(WorldPresenceFeed feed,Guid account,long revision,IReadOnlyList<WorldChronicleEntry> chronicle)
    {
        var s=feed.Snapshot;
        var active=s.ActiveEmbodiments.SingleOrDefault(a=>a.AccountId==account);
        var placement=s.Placements.SingleOrDefault(p=>p.AccountId==account&&p.Presence.Kind==SpiritualParticipantKind.Player&&
            p.Presence.EntityId==active?.EntityId);
        if(placement is null||feed.SimulationTick<0)return null;
        var world=placement.Presence.WorldId;
        var player=placement.Presence.EntityId;
        var tick=feed.SimulationTick;
        var own=s.NpcVisitQuests.Where(q=>q.AccountId==account&&q.PlayerId==player&&q.Definition.WorldId==world)
            .Select(q=>new PlayerQuestView(q.Definition.Title,
                q.State is not (NpcQuestState.Completed or NpcQuestState.Cancelled)&&q.ExpiresTick<=tick?"expired":
                q.State.ToString().ToLowerInvariant(),"individual",null,null,null)
                {QuestId=q.Id,Actions=q.State switch
                {
                    NpcQuestState.Offered when q.ExpiresTick>tick=>["accept","cancel"],
                    NpcQuestState.ObjectiveReached when q.ExpiresTick>tick=>["complete","cancel"],
                    NpcQuestState.Active=>["cancel"],
                    NpcQuestState.Offered or NpcQuestState.ObjectiveReached=>["cancel"],
                    _=>[]
                }});
        var group=s.CollectiveQuests.Where(q=>q.Definition.WorldId==world&&q.Members.Any(m=>m.AccountId==account&&m.PlayerId==player))
            .Select(q=>new PlayerQuestView(q.Definition.Title,
                q.State is not (CollectiveQuestState.Completed or CollectiveQuestState.Cancelled)&&q.ExpiresTick<=tick?"expired":
                q.State.ToString().ToLowerInvariant(),"collective",q.Members.Count(m=>m.Contributed),q.Members.Count,
                q.Members.Single(m=>m.AccountId==account&&m.PlayerId==player).Contributed)
                {QuestId=q.Id,Actions=q.State switch
                {
                    CollectiveQuestState.Recruiting when q.ExpiresTick>tick&&!q.Members.Single(m=>m.AccountId==account).Accepted=>["accept","cancel"],
                    CollectiveQuestState.Active when q.ExpiresTick>tick&&q.Leader==account&&q.Members.All(m=>m.Contributed)=>["complete","cancel"],
                    CollectiveQuestState.Recruiting or CollectiveQuestState.Active=>["cancel"],
                    _=>[]
                }});
        var era=s.WorldEras.SingleOrDefault(e=>e.Definition.WorldId==world&&e.EndedRevision is null)?.Definition.Title;
        var events=s.WorldEvents.Where(e=>e.Definition.WorldId==world&&e.Definition.PublishChronicle)
            .Select(e=>WorldEventPolicy.At(e,tick)).Where(e=>e.Phase!=WorldEventPhase.Scheduled)
            .OrderBy(e=>e.Phase==WorldEventPhase.Active?0:1).ThenBy(e=>e.Definition.EventId,StringComparer.Ordinal)
            .Take(20).Select(e=>new PlayerWorldEventView(e.Definition.Title,e.Phase.ToString().ToLowerInvariant())).ToArray();
        var quests=own.Concat(group).OrderBy(q=>q.State is "completed" or "cancelled" or "expired"?1:0)
            .ThenBy(q=>q.Title,StringComparer.Ordinal).Take(20).ToArray();
        return new(era,tick,revision,quests,events,chronicle);
    }
}
