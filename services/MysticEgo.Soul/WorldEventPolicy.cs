namespace MysticEgo.Soul;

public enum WorldEventPhase { Scheduled, Active, Resolved, Expired }

/// <summary>Approved one-time world event. A directed passage is closed during the
/// logical time window unless an approved collective quest resolves it first.</summary>
public sealed record WorldEventDefinition(string EventId,string WorldId,string Title,
    string FromArea,string ToArea,long StartTick,long EndTick,string? ResolutionQuestDefinitionId=null)
{
    // Explicit operator approval of the title and outcome for an in-world public chronicle.
    public bool PublishChronicle {get;init;}
}
public sealed record WorldEventState(WorldEventDefinition Definition,WorldEventPhase Phase,Guid? ResolvedByQuestId=null);
internal sealed record RefreshWorldEvents:WorldSimulationEvent;

public static class WorldEventPolicy
{
    public const int MaxEvents=64;
    public static bool Valid(WorldEventDefinition? d)
    {
        static bool Text(string? s,int max)=>!string.IsNullOrWhiteSpace(s)&&s.Length<=max&&s==s.Trim()&&!s.Any(char.IsControl);
        return d is not null&&Text(d.EventId,80)&&Text(d.WorldId,256)&&Text(d.Title,100)&&
            Text(d.FromArea,256)&&Text(d.ToArea,256)&&d.FromArea!=d.ToArea&&
            d.StartTick>=0&&d.EndTick>d.StartTick&&
            (d.ResolutionQuestDefinitionId is null||Text(d.ResolutionQuestDefinitionId,80));
    }
    public static WorldEventState At(WorldEventState state,long tick)
    {
        if(state.Phase is WorldEventPhase.Resolved or WorldEventPhase.Expired)return state;
        if(tick>=state.Definition.EndTick)return state with {Phase=WorldEventPhase.Expired};
        if(tick>=state.Definition.StartTick)return state with {Phase=WorldEventPhase.Active};
        return state;
    }
    public static bool Blocks(IEnumerable<WorldEventState> events,string world,string from,string to,long tick)=>
        events.Any(e=>At(e,tick).Phase==WorldEventPhase.Active&&e.Definition.WorldId==world&&
            e.Definition.FromArea==from&&e.Definition.ToArea==to);
}
