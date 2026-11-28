namespace MysticEgo.Soul;

public sealed record SimulationArea(string WorldId,string AreaId,string Name);
public sealed record SimulationPassage(string WorldId,string FromArea,string ToArea);
public abstract record WorldSimulationEvent;
public sealed record SpawnWorldPlayer(string EntityId,Guid AccountId,string WorldId,string AreaId,string Name):WorldSimulationEvent;
public sealed record SpawnWorldNpc(string EntityId,string WorldId,string AreaId,string Name,SpiritualNpcProfile Profile):WorldSimulationEvent;
public sealed record MoveWorldEntity(string EntityId,string DestinationArea):WorldSimulationEvent;
public sealed record SelectWorldEmbodiment(Guid AccountId,string? EntityId):WorldSimulationEvent;
public sealed record RetireWorldEntity(string EntityId):WorldSimulationEvent;
public sealed record SetSpiritualPermission(string SenderId,string RecipientId,bool Allowed):WorldSimulationEvent;
public sealed record SetNpcInitiativeConsent(Guid AccountId,string PlayerId,string NpcId,bool Enabled):WorldSimulationEvent;
public sealed record SetConfirmedWorldFriendship(string FirstId,string SecondId,bool Confirmed):WorldSimulationEvent;

/// <summary>Internal deterministic state transitions over a trusted, operator-provided topology.
/// No client, MCP, model-generated or messenger event is accepted directly. The caller must
/// authorize every event, including friendship confirmations and movement conditions.
/// Publication is atomic with lifetime fencing in WorldAuthorityStore.</summary>
public sealed class WorldSimulationCore
{
    private readonly WorldAuthorityStore store;
    private readonly Dictionary<(string World,string Area),string> areas=new();
    private readonly HashSet<(string World,string From,string To)> passages=new();
    private readonly Dictionary<string,NpcVisitQuestDefinition> questDefinitions=new(StringComparer.Ordinal);
    private static bool Valid(string? text,int max)=>!string.IsNullOrWhiteSpace(text)&&text.Length<=max&&
        text==text.Trim()&&!text.Any(char.IsControl);
    public WorldSimulationCore(WorldAuthorityStore store,IEnumerable<SimulationArea> topology,
        IEnumerable<SimulationPassage> connections,IEnumerable<NpcVisitQuestDefinition>? quests=null)
    {
        this.store=store;
        foreach(var area in topology)
        {
            if(area is null||!Valid(area.WorldId,256)||!Valid(area.AreaId,256)||!Valid(area.Name,80)||
                areas.Count>=2048||!areas.TryAdd((area.WorldId,area.AreaId),area.Name))
                throw new ArgumentException("Invalid simulation area.");
        }
        foreach(var route in connections)
        {
            if(route is null||route.FromArea==route.ToArea||!areas.ContainsKey((route.WorldId,route.FromArea))||
                !areas.ContainsKey((route.WorldId,route.ToArea))||passages.Count>=8192||
                !passages.Add((route.WorldId,route.FromArea,route.ToArea)))
                throw new ArgumentException("Invalid simulation passage.");
        }
        foreach(var quest in quests??[])
            if(!NpcVisitQuestPolicy.Valid(quest)||questDefinitions.Count>=64||
                !areas.ContainsKey((quest.WorldId,quest.DestinationArea))||!questDefinitions.TryAdd(quest.DefinitionId,quest))
                throw new ArgumentException("Invalid quest definition.");
        // Reject missing predecessors, cross-world chains and cycles at startup.
        foreach(var definition in questDefinitions.Values)
        {
            var seen=new HashSet<string>(StringComparer.Ordinal){definition.DefinitionId};
            var cursor=definition;
            while(cursor.PrerequisiteDefinitionId is { } predecessor)
            {
                if(!seen.Add(predecessor)||!questDefinitions.TryGetValue(predecessor,out var prior)||
                    prior.WorldId!=definition.WorldId)
                    throw new ArgumentException("Invalid quest prerequisite graph.");
                cursor=prior;
            }
        }
    }

    public bool Apply(long expected,IReadOnlyList<WorldSimulationEvent> events,out long revision)
    {
        revision=expected;
        if(expected<0||events is null||events.Count is <1 or >64)return false;
        var current=store.Current();
        revision=current?.Revision??0;
        if(revision!=expected)return false;
        var previous=current?.Feed.Snapshot??new SpiritualWorldSnapshot([],[],[],[]);
        var placements=previous.Placements.ToDictionary(p=>p.Presence.EntityId,StringComparer.Ordinal);
        var active=previous.ActiveEmbodiments.ToDictionary(a=>a.AccountId,a=>a.EntityId);
        var names=previous.ContactLabels.ToDictionary(x=>x.EntityId,x=>x.Name,StringComparer.Ordinal);
        var profiles=previous.NpcProfiles.ToDictionary(x=>x.EntityId,StringComparer.Ordinal);
        var grants=previous.Permissions.Select(x=>(x.SenderId,x.RecipientId)).ToHashSet();
        var consents=previous.NpcInitiativeConsents.ToHashSet();
        var relationships=previous.NpcRelationships.ToDictionary(x=>(x.AccountId,x.PlayerId,x.NpcId));
        var relationshipReceipts=previous.NpcRelationshipReceipts.ToHashSet();
        var quests=previous.NpcVisitQuests.ToDictionary(x=>x.Id);
        var tick=current?.Feed.SimulationTick??0;
        var friends=previous.Friendships.Select(x=>Pair(x.FirstId,x.SecondId)).ToHashSet();
        // Retire then respawn in one batch is also prohibited.
        var removed=new HashSet<string>(StringComparer.Ordinal);
        if(placements.Values.Any(p=>!areas.ContainsKey((p.Presence.WorldId,p.Presence.AreaId))))return false;
        bool Spawn(string id,string world,string area,string name,SpiritualParticipantKind kind,Guid? owner)
        {
            if(!Valid(id,256)||!Valid(name,80)||!areas.ContainsKey((world,area))||
                placements.Count>=2048||removed.Contains(id)||
                !placements.TryAdd(id,new(new(id,world,area,kind),owner)))return false;
            names[id]=name;return true;
        }
        bool ActivePlayer(Guid owner,string id)=>owner!=Guid.Empty&&active.GetValueOrDefault(owner)==id&&
            placements.TryGetValue(id,out var player)&&player.AccountId==owner&&player.Presence.Kind==SpiritualParticipantKind.Player;
        bool CanSpeak(Guid owner,string player,string npc,string world)=>
            ActivePlayer(owner,player)&&placements.TryGetValue(npc,out var giver)&&giver.Presence.Kind==SpiritualParticipantKind.Npc&&
            giver.Presence.WorldId==world&&profiles.ContainsKey(npc)&&
            SpiritualConnectionPolicy.Evaluate(placements[player].Presence,giver.Presence,false)==SpiritualConnectionDecision.Local&&
            grants.Contains((player,npc))&&grants.Contains((npc,player));
        bool Approved(NpcVisitQuest q)=>questDefinitions.TryGetValue(q.Definition.DefinitionId,out var def)&&def==q.Definition;
        bool Prerequisites(Guid owner,string player,NpcVisitQuestDefinition definition)
        {
            // Require the complete approved ancestor chain. A historical completion of a changed
            // definition, another incarnation, or a cancelled quest cannot unlock a successor.
            var cursor=definition;
            while(cursor.PrerequisiteDefinitionId is { } predecessor)
            {
                if(!questDefinitions.TryGetValue(predecessor,out var prior)||
                    !quests.Values.Any(q=>q.AccountId==owner&&q.PlayerId==player&&
                        q.Definition==prior&&q.State==NpcQuestState.Completed&&relationshipReceipts.Contains(q.Id)))
                    return false;
                cursor=prior;
            }
            return true;
        }
        bool Relationship(Guid owner,string player,string npc,Guid receipt,NpcRelationshipOutcome outcome)
        {
            var key=(owner,player,npc);
            if(receipt==Guid.Empty||relationshipReceipts.Count>=NpcRelationshipPolicy.MaxReceipts||
                relationshipReceipts.Contains(receipt)||(!relationships.ContainsKey(key)&&relationships.Count>=NpcRelationshipPolicy.MaxRelationships))
                return false;
            var prior=relationships.GetValueOrDefault(key)??new NpcRelationship(owner,player,npc,0,0);
            if(NpcRelationshipPolicy.Apply(prior,outcome) is not { } updated)return false;
            relationships[key]=updated;relationshipReceipts.Add(receipt);return true;
        }
        foreach(var e in events)
        {
            switch(e)
            {
                case SpawnWorldPlayer player:
                    if(player.AccountId==Guid.Empty||!Spawn(player.EntityId,player.WorldId,player.AreaId,player.Name,
                        SpiritualParticipantKind.Player,player.AccountId))return false;
                    break;
                case SpawnWorldNpc npc:
                    if(npc.Profile is null||npc.Profile.EntityId!=npc.EntityId||
                        !Spawn(npc.EntityId,npc.WorldId,npc.AreaId,npc.Name,SpiritualParticipantKind.Npc,null))return false;
                    profiles[npc.EntityId]=npc.Profile;
                    break;
                case MoveWorldEntity move:
                    if(!placements.TryGetValue(move.EntityId,out var location)||
                        !passages.Contains((location.Presence.WorldId,location.Presence.AreaId,move.DestinationArea)))return false;
                    placements[move.EntityId]=location with {Presence=location.Presence with {AreaId=move.DestinationArea}};
                    // A visit is recorded only by a successful simulation movement after acceptance.
                    if(location.AccountId is Guid visitor&&ActivePlayer(visitor,move.EntityId))
                        foreach(var q in quests.Values.Where(q=>q.AccountId==visitor&&q.PlayerId==move.EntityId&&
                            q.State==NpcQuestState.Active&&q.ExpiresTick>tick&&Approved(q)&&
                            Prerequisites(q.AccountId,q.PlayerId,q.Definition)&&
                            q.Definition.WorldId==location.Presence.WorldId&&q.Definition.DestinationArea==move.DestinationArea).ToArray())
                            quests[q.Id]=q with {State=NpcQuestState.ObjectiveReached};
                    break;
                case SelectWorldEmbodiment select:
                    if(select.AccountId==Guid.Empty)return false;
                    if(select.EntityId is null){active.Remove(select.AccountId);break;}
                    if(!placements.TryGetValue(select.EntityId,out var selected)||selected.AccountId!=select.AccountId||
                        selected.Presence.Kind!=SpiritualParticipantKind.Player)return false;
                    active[select.AccountId]=select.EntityId;break;
                case RetireWorldEntity retire:
                    if(!placements.Remove(retire.EntityId))return false;
                    removed.Add(retire.EntityId);names.Remove(retire.EntityId);profiles.Remove(retire.EntityId);
                    foreach(var owner in active.Where(x=>x.Value==retire.EntityId).Select(x=>x.Key).ToArray())active.Remove(owner);
                    grants.RemoveWhere(x=>x.SenderId==retire.EntityId||x.RecipientId==retire.EntityId);
                    friends.RemoveWhere(x=>x.First==retire.EntityId||x.Second==retire.EntityId);
                    consents.RemoveWhere(x=>x.PlayerId==retire.EntityId||x.NpcId==retire.EntityId);
                    foreach(var key in relationships.Keys.Where(k=>k.PlayerId==retire.EntityId||k.NpcId==retire.EntityId).ToArray())
                        relationships.Remove(key);
                    // Keep receipts after retirement: old outcomes can never be applied again.
                    foreach(var q in quests.Values.Where(q=>(q.PlayerId==retire.EntityId||q.Definition.NpcId==retire.EntityId)&&
                        q.State is not (NpcQuestState.Completed or NpcQuestState.Cancelled)).ToArray())
                        quests[q.Id]=q with {State=NpcQuestState.Cancelled};
                    break;
                case SetSpiritualPermission grant:
                    if(grant.SenderId==grant.RecipientId||!placements.TryGetValue(grant.SenderId,out var sender)||
                        !placements.TryGetValue(grant.RecipientId,out var recipient)||
                        sender.Presence.WorldId!=recipient.Presence.WorldId||
                        (sender.AccountId is null&&recipient.AccountId is null))return false;
                    if(grant.Allowed)grants.Add((grant.SenderId,grant.RecipientId));
                    else grants.Remove((grant.SenderId,grant.RecipientId));
                    break;
                case OfferNpcVisitQuest offer:
                    if(offer.QuestId==Guid.Empty||quests.ContainsKey(offer.QuestId)||quests.Count>=NpcVisitQuestPolicy.MaxQuests||
                        !questDefinitions.TryGetValue(offer.DefinitionId,out var definition)||
                        !CanSpeak(offer.AccountId,offer.PlayerId,definition.NpcId,definition.WorldId)||
                        !Prerequisites(offer.AccountId,offer.PlayerId,definition)||
                        placements[offer.PlayerId].Presence.AreaId==definition.DestinationArea||
                        tick>long.MaxValue-definition.DurationTicks||
                        (relationships.GetValueOrDefault((offer.AccountId,offer.PlayerId,definition.NpcId))?.Trust??0)<definition.MinimumTrust||
                        quests.Values.Any(q=>q.AccountId==offer.AccountId&&q.PlayerId==offer.PlayerId&&
                            q.Definition.NpcId==definition.NpcId&&q.Definition.DefinitionId==definition.DefinitionId))return false;
                    quests.Add(offer.QuestId,new(offer.QuestId,offer.AccountId,offer.PlayerId,definition,
                        NpcQuestState.Offered,tick+definition.DurationTicks));
                    break;
                case AcceptNpcVisitQuest accept:
                    if(!quests.TryGetValue(accept.QuestId,out var offered)||offered.AccountId!=accept.AccountId||
                        offered.State!=NpcQuestState.Offered||offered.ExpiresTick<=tick||!Approved(offered)||
                        !Prerequisites(accept.AccountId,offered.PlayerId,offered.Definition)||
                        !CanSpeak(accept.AccountId,offered.PlayerId,offered.Definition.NpcId,offered.Definition.WorldId)||
                        placements[offered.PlayerId].Presence.AreaId==offered.Definition.DestinationArea||
                        (relationships.GetValueOrDefault((accept.AccountId,offered.PlayerId,offered.Definition.NpcId))?.Trust??0)<offered.Definition.MinimumTrust)
                        return false;
                    quests[offered.Id]=offered with {State=NpcQuestState.Active};
                    break;
                case CompleteNpcVisitQuest complete:
                    if(!quests.TryGetValue(complete.QuestId,out var completed)||completed.AccountId!=complete.AccountId||
                        completed.State!=NpcQuestState.ObjectiveReached||completed.ExpiresTick<=tick||!Approved(completed)||
                        !Prerequisites(complete.AccountId,completed.PlayerId,completed.Definition)||
                        !CanSpeak(complete.AccountId,completed.PlayerId,completed.Definition.NpcId,completed.Definition.WorldId)||
                        !Relationship(completed.AccountId,completed.PlayerId,completed.Definition.NpcId,completed.Id,NpcRelationshipOutcome.Helped))
                        return false;
                    quests[completed.Id]=completed with {State=NpcQuestState.Completed};
                    break;
                case CancelNpcVisitQuest cancel:
                    if(!quests.TryGetValue(cancel.QuestId,out var cancelled)||cancelled.AccountId!=cancel.AccountId||
                        !ActivePlayer(cancel.AccountId,cancelled.PlayerId)||
                        cancelled.State is NpcQuestState.Completed or NpcQuestState.Cancelled)return false;
                    quests[cancelled.Id]=cancelled with {State=NpcQuestState.Cancelled};
                    break;
                case RecordNpcRelationshipOutcome outcome:
                    if(outcome.EventId==Guid.Empty||outcome.AccountId==Guid.Empty||
                        relationshipReceipts.Count>=NpcRelationshipPolicy.MaxReceipts||relationshipReceipts.Contains(outcome.EventId)||
                        !placements.TryGetValue(outcome.PlayerId,out var op)||op.AccountId!=outcome.AccountId||
                        op.Presence.Kind!=SpiritualParticipantKind.Player||
                        active.GetValueOrDefault(outcome.AccountId)!=outcome.PlayerId||
                        !placements.TryGetValue(outcome.NpcId,out var on)||on.Presence.Kind!=SpiritualParticipantKind.Npc||
                        SpiritualConnectionPolicy.Evaluate(op.Presence,on.Presence,false)!=SpiritualConnectionDecision.Local||
                        !profiles.ContainsKey(outcome.NpcId))return false;
                    var relationKey=(outcome.AccountId,outcome.PlayerId,outcome.NpcId);
                    if(!relationships.ContainsKey(relationKey)&&relationships.Count>=NpcRelationshipPolicy.MaxRelationships)return false;
                    var prior=relationships.GetValueOrDefault(relationKey)??new NpcRelationship(
                        outcome.AccountId,outcome.PlayerId,outcome.NpcId,0,0);
                    if(NpcRelationshipPolicy.Apply(prior,outcome.Outcome) is not { } updated)return false;
                    relationships[relationKey]=updated;relationshipReceipts.Add(outcome.EventId);
                    break;
                case SetNpcInitiativeConsent consent:
                    if(consent.AccountId==Guid.Empty||!placements.TryGetValue(consent.PlayerId,out var cp)||
                        cp.AccountId!=consent.AccountId||cp.Presence.Kind!=SpiritualParticipantKind.Player||
                        !placements.TryGetValue(consent.NpcId,out var cn)||cn.Presence.Kind!=SpiritualParticipantKind.Npc||
                        cp.Presence.WorldId!=cn.Presence.WorldId)return false;
                    var choice=new NpcInitiativeConsent(consent.AccountId,consent.PlayerId,consent.NpcId);
                    if(consent.Enabled)consents.Add(choice);else consents.Remove(choice);
                    break;
                case SetConfirmedWorldFriendship friend:
                    if(friend.FirstId==friend.SecondId||!placements.TryGetValue(friend.FirstId,out var first)||
                        !placements.TryGetValue(friend.SecondId,out var second)||first.AccountId is null||
                        second.AccountId is null||first.AccountId==second.AccountId||
                        first.Presence.WorldId!=second.Presence.WorldId)return false;
                    var pair=Pair(friend.FirstId,friend.SecondId);
                    if(friend.Confirmed)friends.Add(pair);else friends.Remove(pair);
                    break;
                default:return false;
            }
        }
        // Intermediate identities created and removed in one batch would evade the lifetime
        // registry, so reject that case rather than leave a reusable ID.
        if(removed.Any(id=>!previous.Placements.Any(p=>p.Presence.EntityId==id)))return false;
        var next=new SpiritualWorldSnapshot(placements.Values.ToArray(),
            active.Select(x=>new ActiveEmbodiment(x.Key,x.Value)).ToArray(),
            grants.Select(x=>new SpiritualPermission(x.SenderId,x.RecipientId)).ToArray(),
            friends.Select(x=>new SpiritualFriendship(x.First,x.Second)).ToArray())
        {
            ContactLabels=names.Select(x=>new SpiritualContactLabel(x.Key,x.Value)).ToArray(),
            AreaLabels=placements.Values.Select(p=>(p.Presence.WorldId,p.Presence.AreaId)).Distinct()
                .Select(x=>new SpiritualAreaLabel(x.WorldId,x.AreaId,areas[x])).ToArray(),
            NpcProfiles=profiles.Values.ToArray(),NpcInitiativeConsents=consents.ToArray(),
            NpcRelationships=relationships.Values.ToArray(),NpcRelationshipReceipts=relationshipReceipts.Order().ToArray(),
            NpcVisitQuests=quests.Values.ToArray()
        };
        try{return store.TryPublish(expected,next,out revision);}
        catch(ArgumentException){return false;}
    }

    private static (string First,string Second) Pair(string a,string b)=>
        string.CompareOrdinal(a,b)<0?(a,b):(b,a);
}
