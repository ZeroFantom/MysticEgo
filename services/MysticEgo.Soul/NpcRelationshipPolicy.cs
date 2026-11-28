namespace MysticEgo.Soul;

/// <summary>Directional NPC opinion of one exact owned player incarnation, not a global reputation
/// or friendship grant. Only verified simulation outcomes may update these values.</summary>
public sealed record NpcRelationship(Guid AccountId,string PlayerId,string NpcId,int Trust,int Reputation);
public enum NpcRelationshipOutcome { Helped, KeptPromise, BrokePromise, Harmed }
public sealed record RecordNpcRelationshipOutcome(Guid EventId,Guid AccountId,string PlayerId,string NpcId,
    NpcRelationshipOutcome Outcome):WorldSimulationEvent;
public sealed record NpcRelationshipContext(string Trust,string Reputation);

public static class NpcRelationshipPolicy
{
    public const int MaxRelationships=2048;
    public const int MaxReceipts=8192;
    public static bool Valid(NpcRelationship r)=>r.AccountId!=Guid.Empty&&
        r.Trust is >=-100 and <=100&&r.Reputation is >=-100 and <=100;
    public static NpcRelationship? Apply(NpcRelationship previous,NpcRelationshipOutcome outcome)
    {
        if(!Valid(previous))return null;
        (int Trust,int Reputation)? change=outcome switch
        {
            NpcRelationshipOutcome.Helped=>(5,3),
            NpcRelationshipOutcome.KeptPromise=>(10,5),
            NpcRelationshipOutcome.BrokePromise=>(-15,-5),
            NpcRelationshipOutcome.Harmed=>(-25,-15),
            _=>null
        };
        return change is { } d?previous with {Trust=Math.Clamp(previous.Trust+d.Trust,-100,100),
            Reputation=Math.Clamp(previous.Reputation+d.Reputation,-100,100)}:null;
    }
    public static NpcRelationshipContext Describe(NpcRelationship? relationship)
    {
        static string Band(int n)=>n switch { <=-60=>"hostile", <=-20=>"wary", >=60=>"high", >=20=>"positive", _=>"neutral" };
        return new(Band(relationship?.Trust??0),Band(relationship?.Reputation??0));
    }
}
