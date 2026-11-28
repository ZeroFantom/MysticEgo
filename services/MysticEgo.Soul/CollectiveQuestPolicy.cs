namespace MysticEgo.Soul;

public enum CollectiveQuestState { Recruiting, Active, Completed, Cancelled }
public sealed record CollectiveQuestDefinition(string DefinitionId,string NpcId,string WorldId,string DestinationArea,
    string Title,long DurationTicks=600,int MinimumTrust=0);
public sealed record CollectiveQuestMember(Guid AccountId,string PlayerId,Guid RewardId,
    bool Accepted=false,bool Contributed=false);
public sealed record CollectiveVisitQuest(Guid Id,CollectiveQuestDefinition Definition,Guid Leader,
    IReadOnlyList<CollectiveQuestMember> Members,CollectiveQuestState State,long ExpiresTick);
public sealed record CollectiveQuestInvite(Guid AccountId,string PlayerId);
public sealed record OfferCollectiveQuest(Guid QuestId,Guid Leader,string DefinitionId,
    IReadOnlyList<CollectiveQuestInvite> Members):WorldSimulationEvent;
public sealed record AcceptCollectiveQuest(Guid QuestId,Guid AccountId):WorldSimulationEvent;
public sealed record CompleteCollectiveQuest(Guid QuestId,Guid AccountId):WorldSimulationEvent;
public sealed record CancelCollectiveQuest(Guid QuestId,Guid AccountId):WorldSimulationEvent;

public static class CollectiveQuestPolicy
{
    public const int MaxQuests=128;
    public static bool Valid(CollectiveQuestDefinition? d)
    {
        static bool Text(string? s,int max)=>!string.IsNullOrWhiteSpace(s)&&s.Length<=max&&s==s.Trim()&&!s.Any(char.IsControl);
        return d is not null&&Text(d.DefinitionId,80)&&Text(d.NpcId,256)&&Text(d.WorldId,256)&&
            Text(d.DestinationArea,256)&&Text(d.Title,100)&&d.DurationTicks is >=1 and <=1000000&&
            d.MinimumTrust is >=-100 and <=100;
    }
}
