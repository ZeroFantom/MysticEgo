using MysticEgo.Soul;

internal static class NpcRelationshipSmoke
{
    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("npc-relationship-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var store=new WorldAuthorityStore(path,TimeProvider.System);
            SimulationArea[] areas=[new("w","town","Town"),new("w","forest","Forest")];
            SimulationPassage[] paths=[new("w","town","forest"),new("w","forest","town")];
            var core=new WorldSimulationCore(store,areas,paths);
            var a=Guid.NewGuid();var b=Guid.NewGuid();
            var planner=new NpcInitiativePlanner([new("trusted-greeting","npc","w","town","Welcome back."){MinimumTrust=20}]);
            void Check(bool ok,string label){if(!ok)throw new Exception("NPC relationships: "+label);}
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","Hero"),
                new SpawnWorldPlayer("b",b,"w","town","Other"),
                new SpawnWorldNpc("npc","w","town","Keeper",new("npc","Patient","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),
                new SetNpcInitiativeConsent(a,"a","npc",true),new SetSpiritualPermission("a","npc",true),
                new SetSpiritualPermission("npc","a",true)],out var rev),"setup");
            Check(!planner.Step(store,rev),"trust threshold");
            var first=new RecordNpcRelationshipOutcome(Guid.NewGuid(),a,"a","npc",NpcRelationshipOutcome.KeptPromise);
            Check(core.Apply(rev,[first],out rev),"verified outcome");
            Check(!core.Apply(rev,[first],out _),"replay denied");
            Check(!core.Apply(rev,[first with {EventId=Guid.NewGuid(),AccountId=b}],out _),"wrong owner");
            Check(!core.Apply(rev,[first with {EventId=Guid.NewGuid(),Outcome=(NpcRelationshipOutcome)999}],out _),"unknown outcome");
            Check(core.Apply(rev,[first with {EventId=Guid.NewGuid()}],out rev),"second outcome");
            var state=WorldAuthorityStore.ReadCurrent(path)!;
            var relation=state.Feed.Snapshot.NpcRelationships.Single();
            Check(relation.Trust==20&&relation.Reputation==10,"fixed scores");
            Check(NpcRelationshipPolicy.Describe(relation).Trust=="positive","coarse context");
            Check(planner.Step(store,rev)&&store.InitiativeHistory(a).Count==1&&store.InitiativeHistory(b).Count==0,"qualified private initiative");
            store=new WorldAuthorityStore(path,TimeProvider.System);core=new WorldSimulationCore(store,areas,paths);
            Check(!core.Apply(rev,[first],out _),"receipt survives restart");
            Check(core.Apply(rev,[new MoveWorldEntity("a","forest")],out rev),"move");
            Check(!core.Apply(rev,[first with {EventId=Guid.NewGuid()}],out _),"remote outcome denied");
            Check(core.Apply(rev,[new RetireWorldEntity("npc")],out rev),"retire");
            state=WorldAuthorityStore.ReadCurrent(path)!;
            Check(state.Feed.Snapshot.NpcRelationships.Count==0&&state.Feed.Snapshot.NpcRelationshipReceipts.Count==2,"retirement keeps dedup");
            var capped=NpcRelationshipPolicy.Apply(new(a,"a","npc",98,99),NpcRelationshipOutcome.Helped)!;
            Check(capped.Trust==100&&capped.Reputation==100,"bounded scores");
            Console.WriteLine("NPC relationship outcomes, replay, trust thresholds, ownership and persistence passed");
        }
        finally{dir.Delete(true);}
    }
}
