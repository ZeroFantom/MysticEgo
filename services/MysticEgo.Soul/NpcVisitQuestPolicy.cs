namespace MysticEgo.Soul;

public enum NpcQuestState { Offered, Active, ObjectiveReached, Completed, Cancelled }
/// <summary>Approved quest definition. Narrative is not evidence of completion.
/// The objective is a server-observed visit after acceptance, followed by return to the giver.</summary>
public sealed record NpcVisitQuestDefinition(string DefinitionId,string NpcId,string WorldId,string DestinationArea,
    string Title,string Description,int MinimumTrust=0,long DurationTicks=600)
{
    // Optional preceding approved definition. Multiple branches may share a predecessor.
    // Definition IDs are stable, versioned content identities, not user-controlled quest IDs.
    public string? PrerequisiteDefinitionId {get;init;}
}
public sealed record NpcVisitQuest(Guid Id,Guid AccountId,string PlayerId,NpcVisitQuestDefinition Definition,
    NpcQuestState State,long ExpiresTick);
public sealed record OfferNpcVisitQuest(Guid QuestId,Guid AccountId,string PlayerId,string DefinitionId):WorldSimulationEvent;
public sealed record AcceptNpcVisitQuest(Guid QuestId,Guid AccountId):WorldSimulationEvent;
public sealed record CompleteNpcVisitQuest(Guid QuestId,Guid AccountId):WorldSimulationEvent;
public sealed record CancelNpcVisitQuest(Guid QuestId,Guid AccountId):WorldSimulationEvent;

public static class NpcVisitQuestPolicy
{
    public const int MaxQuests=1024;
    public static bool Valid(NpcVisitQuestDefinition? d)
    {
        static bool Text(string? value,int max)=>!string.IsNullOrWhiteSpace(value)&&value.Length<=max&&
            value==value.Trim()&&!value.Any(char.IsControl);
        return d is not null&&Text(d.DefinitionId,80)&&Text(d.NpcId,256)&&Text(d.WorldId,256)&&
            Text(d.DestinationArea,256)&&Text(d.Title,100)&&Text(d.Description,800)&&
            d.MinimumTrust is >=-100 and <=100&&d.DurationTicks is >=1 and <=1000000&&
            (d.PrerequisiteDefinitionId is null||
                Text(d.PrerequisiteDefinitionId,80)&&d.PrerequisiteDefinitionId!=d.DefinitionId);
    }
}
