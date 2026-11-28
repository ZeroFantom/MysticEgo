namespace MysticEgo.Soul;

// Explicit consent for one owned incarnation and one NPC. Trusted caller must obtain
// player authorization; a simulation operator cannot infer consent from friendship.
public sealed record NpcInitiativeConsent(Guid AccountId,string PlayerId,string NpcId);
public sealed record NpcInitiativeRule(string RuleId,string NpcId,string WorldId,string AreaId,string Text)
{
    public int MinimumTrust {get;init;}=-100;
}

/// <summary>Approved scripted greetings only. Never accepts model output or chat text.</summary>
public sealed class NpcInitiativePlanner
{
    private readonly NpcInitiativeRule[] rules;
    public NpcInitiativePlanner(IEnumerable<NpcInitiativeRule> input)
    {
        rules=input.Take(65).ToArray();
        if(rules.Length>64||rules.Any(r=>!Valid(r))||
            rules.Select(r=>(r.NpcId,r.RuleId)).Distinct().Count()!=rules.Length)
            throw new ArgumentException("Invalid NPC initiative rules.");
    }
    internal static bool Valid(NpcInitiativeRule? r)
    {
        static bool Text(string? s,int max)=>!string.IsNullOrWhiteSpace(s)&&s.Length<=max&&
            s==s.Trim()&&!s.Any(char.IsControl);
        return r is not null&&Text(r.RuleId,80)&&Text(r.NpcId,256)&&Text(r.WorldId,256)&&
            Text(r.AreaId,256)&&Text(r.Text,500)&&r.MinimumTrust is >=-100 and <=100;
    }
    internal static IEnumerable<NpcInitiativeConsent> Targets(SpiritualWorldSnapshot s,NpcInitiativeRule rule)
    {
        var npc=s.Placements.SingleOrDefault(x=>x.Presence.EntityId==rule.NpcId);
        if(npc is null||npc.Presence.Kind!=SpiritualParticipantKind.Npc||npc.AccountId is not null||
            npc.Presence.WorldId!=rule.WorldId||npc.Presence.AreaId!=rule.AreaId||
            !s.NpcProfiles.Any(p=>p.EntityId==rule.NpcId))yield break;
        var grants=s.Permissions.Select(p=>(p.SenderId,p.RecipientId)).ToHashSet();
        var players=s.Placements.Where(x=>x.Presence.Kind==SpiritualParticipantKind.Player)
            .ToDictionary(x=>x.Presence.EntityId,StringComparer.Ordinal);
        var active=s.ActiveEmbodiments.ToDictionary(x=>x.AccountId,x=>x.EntityId);
        var trust=s.NpcRelationships.ToDictionary(x=>(x.AccountId,x.PlayerId,x.NpcId),x=>x.Trust);
        foreach(var consent in s.NpcInitiativeConsents.OrderBy(c=>c.PlayerId,StringComparer.Ordinal))
            if(consent.NpcId==rule.NpcId&&players.TryGetValue(consent.PlayerId,out var player)&&
                player.AccountId==consent.AccountId&&active.GetValueOrDefault(consent.AccountId)==consent.PlayerId&&
                trust.GetValueOrDefault((consent.AccountId,consent.PlayerId,rule.NpcId))>=rule.MinimumTrust&&
                grants.Contains((rule.NpcId,consent.PlayerId))&&grants.Contains((consent.PlayerId,rule.NpcId))&&
                SpiritualConnectionPolicy.Evaluate(npc.Presence,player.Presence,false)==SpiritualConnectionDecision.Local)
                yield return consent;
    }
    public bool Step(WorldAuthorityStore store,long expected)
    {
        // Bound checks and avoid repeatedly hammering storage when no NPC is eligible.
        var state=store.Current();
        if(state is null||state.Revision!=expected)return false;
        foreach(var rule in rules)
            if(Targets(state.Feed.Snapshot,rule).Any()&&store.TryInitiative(expected,rule))return true;
        return false;
    }
}
