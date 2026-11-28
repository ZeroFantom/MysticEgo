using MysticEgo.Soul;

internal static class NpcQuestChainSmoke
{
    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("npc-quest-chain-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var store=new WorldAuthorityStore(path,TimeProvider.System);
            SimulationArea[] areas=[new("w","town","Town"),new("w","forest","Forest"),new("w","hill","Hill"),new("other","town","Other")];
            SimulationPassage[] links=[new("w","town","forest"),new("w","forest","town"),new("w","town","hill"),new("w","hill","town")];
            var first=new NpcVisitQuestDefinition("first-v1","keeper","w","forest","Forest","Visit the forest.");
            var second=new NpcVisitQuestDefinition("second-v1","smith","w","hill","Hill","Visit the hill.")
                {PrerequisiteDefinitionId="first-v1"};
            var branch=second with {DefinitionId="branch-v1",Title="Another path"};
            NpcVisitQuestDefinition[] definitions=[first,second,branch];
            void Check(bool ok,string label){if(!ok)throw new Exception("NPC quest chain: "+label);}
            void Invalid(NpcVisitQuestDefinition[] defs)
            {
                try{_ = new WorldSimulationCore(store,areas,links,defs);throw new Exception("invalid graph accepted");}
                catch(ArgumentException){}
            }
            Invalid([second]);
            Invalid([first with {PrerequisiteDefinitionId=second.DefinitionId},second]);
            Invalid([first,second with {WorldId="other",DestinationArea="town"}]);
            var core=new WorldSimulationCore(store,areas,links,definitions);
            var a=Guid.NewGuid();var b=Guid.NewGuid();var q1=Guid.NewGuid();var q2=Guid.NewGuid();
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","Hero"),
                new SpawnWorldPlayer("a2",a,"w","town","Second incarnation"),
                new SpawnWorldPlayer("b",b,"w","town","Other"),
                new SpawnWorldNpc("keeper","w","town","Keeper",new("keeper","Patient","Brief",[])),
                new SpawnWorldNpc("smith","w","town","Smith",new("smith","Direct","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),
                new SetSpiritualPermission("a","keeper",true),new SetSpiritualPermission("keeper","a",true),
                new SetSpiritualPermission("a","smith",true),new SetSpiritualPermission("smith","a",true),
                new SetSpiritualPermission("a2","smith",true),new SetSpiritualPermission("smith","a2",true),
                new SetSpiritualPermission("b","smith",true),new SetSpiritualPermission("smith","b",true)],out var rev),"setup");
            Check(!core.Apply(rev,[new OfferNpcVisitQuest(q2,a,"a","second-v1")],out _),"locked");
            Check(core.Apply(rev,[new OfferNpcVisitQuest(q1,a,"a","first-v1"),new AcceptNpcVisitQuest(q1,a),
                new MoveWorldEntity("a","forest"),new MoveWorldEntity("a","town")],out rev),"objective reached");
            Check(!core.Apply(rev,[new OfferNpcVisitQuest(q2,a,"a","second-v1")],out _),"objective alone not enough");
            Check(core.Apply(rev,[new CompleteNpcVisitQuest(q1,a)],out rev),"complete prerequisite");
            store=new WorldAuthorityStore(path,TimeProvider.System);
            core=new WorldSimulationCore(store,areas,links,definitions);
            Check(!core.Apply(rev,[new OfferNpcVisitQuest(Guid.NewGuid(),b,"b","second-v1")],out _),"other player locked");
            Check(core.Apply(rev,[new SelectWorldEmbodiment(a,"a2")],out rev),"switch");
            Check(!core.Apply(rev,[new OfferNpcVisitQuest(Guid.NewGuid(),a,"a2","second-v1")],out _),"other incarnation locked");
            Check(core.Apply(rev,[new SelectWorldEmbodiment(a,"a")],out rev),"switch back");
            var changed=new WorldSimulationCore(store,areas,links,[first with {Description="Changed objective narrative"},second,branch]);
            Check(!changed.Apply(rev,[new OfferNpcVisitQuest(q2,a,"a","second-v1")],out _),"changed predecessor denied");
            Check(core.Apply(rev,[new OfferNpcVisitQuest(q2,a,"a","second-v1"),new AcceptNpcVisitQuest(q2,a),
                new OfferNpcVisitQuest(Guid.NewGuid(),a,"a","branch-v1")],out rev),"cross NPC branching");
            Check(core.Apply(rev,[new MoveWorldEntity("a","hill"),new MoveWorldEntity("a","town"),
                new CompleteNpcVisitQuest(q2,a)],out rev),"complete successor");
            var snapshot=WorldAuthorityStore.ReadCurrent(path)!.Feed.Snapshot;
            Check(snapshot.NpcVisitQuests.Count(q=>q.State==NpcQuestState.Completed)==2&&
                snapshot.NpcRelationshipReceipts.Count==2,"two independent completion receipts");
            Console.WriteLine("NPC quest chain graph, prerequisites, branching, restart and incarnation isolation passed");
        }
        finally{dir.Delete(true);}
    }
}
