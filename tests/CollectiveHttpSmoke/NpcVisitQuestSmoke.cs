using MysticEgo.Soul;

internal static class NpcVisitQuestSmoke
{
    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("npc-visit-quest-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var store=new WorldAuthorityStore(path,TimeProvider.System);
            SimulationArea[] areas=[new("w","town","Town"),new("w","forest","Forest")];
            SimulationPassage[] links=[new("w","town","forest"),new("w","forest","town")];
            NpcVisitQuestDefinition[] definitions=[new("visit","npc","w","forest","Visit the forest","Return to the keeper.")];
            var core=new WorldSimulationCore(store,areas,links,definitions);
            var a=Guid.NewGuid();var b=Guid.NewGuid();var quest=Guid.NewGuid();
            void Check(bool ok,string label){if(!ok)throw new Exception("NPC visit quest: "+label);}
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","Hero"),new SpawnWorldPlayer("b",b,"w","town","Other"),
                new SpawnWorldNpc("npc","w","town","Keeper",new("npc","Patient","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),
                new SetSpiritualPermission("a","npc",true),new SetSpiritualPermission("npc","a",true)],out var rev),"setup");
            Check(!core.Apply(rev,[new OfferNpcVisitQuest(quest,a,"a","unknown")],out _),"unknown definition");
            Check(core.Apply(rev,[new OfferNpcVisitQuest(quest,a,"a","visit")],out rev),"offer");
            Check(!core.Apply(rev,[new AcceptNpcVisitQuest(quest,b)],out _),"wrong owner");
            Check(core.Apply(rev,[new MoveWorldEntity("a","forest"),new MoveWorldEntity("a","town")],out rev),"pre-accept visit");
            Check(core.Apply(rev,[new AcceptNpcVisitQuest(quest,a)],out rev),"accept");
            Check(!core.Apply(rev,[new CompleteNpcVisitQuest(quest,a)],out _),"no pre-accept credit");
            Check(core.Apply(rev,[new MoveWorldEntity("a","forest")],out rev),"verified visit");
            Check(!core.Apply(rev,[new CompleteNpcVisitQuest(quest,a)],out _),"remote turn-in");
            store=new WorldAuthorityStore(path,TimeProvider.System);core=new WorldSimulationCore(store,areas,links,definitions);
            Check(core.Apply(rev,[new MoveWorldEntity("a","town"),new CompleteNpcVisitQuest(quest,a)],out rev),"return and complete");
            var state=WorldAuthorityStore.ReadCurrent(path)!.Feed.Snapshot;
            Check(state.NpcVisitQuests.Single().State==NpcQuestState.Completed&&state.NpcRelationships.Single().Trust==5&&
                state.NpcRelationships.Single().Reputation==3,"atomic relationship reward");
            Check(!core.Apply(rev,[new CompleteNpcVisitQuest(quest,a)],out _),"no repeat reward");
            Check(!core.Apply(rev,[new OfferNpcVisitQuest(Guid.NewGuid(),a,"a","visit")],out _),"no repeated offer");
            Console.WriteLine("NPC quest lifecycle, objective verification, ownership, persistence and reward dedup passed");
        }
        finally{dir.Delete(true);}
    }
}
