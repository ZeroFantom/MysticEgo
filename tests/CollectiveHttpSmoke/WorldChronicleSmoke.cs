using MysticEgo.Soul;

internal static class WorldChronicleSmoke
{
    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("world-chronicle-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var store=new WorldAuthorityStore(path,TimeProvider.System);
            SimulationArea[] areas=[new("w","town","Town"),new("w","forest","Forest"),new("w","hill","Hill"),
                new("w","bridge","Bridge"),new("other","town","Town"),new("other","hill","Hill")];
            SimulationPassage[] links=[new("w","town","bridge"),new("w","town","forest"),new("w","forest","town"),
                new("w","hill","bridge"),new("other","town","hill")];
            CollectiveQuestDefinition[] groups=[new("repair","keeper","w","forest","Repair")];
            WorldEventDefinition[] events=[
                new("bridge","w","Broken bridge","town","bridge",0,100,"repair"){PublishChronicle=true},
                new("hidden","w","Private event","hill","bridge",0,100),
                new("other","other","Other world","town","hill",0,100){PublishChronicle=true}];
            var core=new WorldSimulationCore(store,areas,links,collectiveQuests:groups,worldEvents:events);
            var a=Guid.NewGuid();var b=Guid.NewGuid();var q=Guid.NewGuid();
            void Check(bool ok,string label){if(!ok)throw new Exception("Chronicle: "+label);}
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","A"),new SpawnWorldPlayer("b",b,"w","town","B"),
                new SpawnWorldNpc("keeper","w","town","Keeper",new("keeper","Patient","Brief",[]){RecallLocalChronicle=true}),
                new SpawnWorldNpc("silent","w","town","Silent",new("silent","Patient","Brief",[])),
                new SpawnWorldNpc("distant","w","hill","Distant",new("distant","Patient","Brief",[]){RecallLocalChronicle=true}),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),
                new SetSpiritualPermission("a","keeper",true),new SetSpiritualPermission("keeper","a",true),
                new SetSpiritualPermission("b","keeper",true),new SetSpiritualPermission("keeper","b",true)],out var rev),"setup");
            Check(store.ReadChronicle("w").Entries.Single().Outcome=="passage_closed","approved public event");
            Check(store.ReadChronicle("other").Entries.Single().Title=="Other world","world isolation");
            Check(store.ReadNpcChronicle("keeper").Count==1&&store.ReadNpcChronicle("silent").Count==0&&
                store.ReadNpcChronicle("distant").Count==0&&store.ReadNpcChronicle("a").Count==0,"local opt-in");
            Check(!core.Apply(rev,[new MoveWorldEntity("a","bridge")],out _),"blocked");
            Check(store.ReadChronicle("w").Entries.Count==1,"failed mutation no history");
            Check(core.Apply(rev,[new OfferCollectiveQuest(q,a,"repair",[new(a,"a"),new(b,"b")]),
                new AcceptCollectiveQuest(q,a),new AcceptCollectiveQuest(q,b),
                new MoveWorldEntity("a","forest"),new MoveWorldEntity("a","town"),
                new MoveWorldEntity("b","forest"),new MoveWorldEntity("b","town"),new CompleteCollectiveQuest(q,a)],out rev),"resolution");
            var page=store.ReadChronicle("w",limit:1);
            Check(page.Entries.Single().Outcome=="passage_restored_by_players"&&page.NextBeforeSequence.HasValue,"newest page");
            Check(store.ReadChronicle("w",page.NextBeforeSequence,1).Entries.Single().Outcome=="passage_closed","older page");
            var state=WorldAuthorityStore.ReadCurrent(path)!;
            Check(!store.TryPublish(rev,state.Feed.Snapshot with {WorldEvents=[]},out _),"cannot erase event history");
            store=new WorldAuthorityStore(path,TimeProvider.System);
            Check(store.ReadChronicle("w").Entries.Count==2&&store.ReadNpcChronicle("keeper").Count==2,"durable history");
            Check(!store.TryPublish(rev-1,state.Feed.Snapshot,out _),"stale revision");
            Check(store.ReadChronicle("w").Entries.Count==2,"no duplicates");
            Console.WriteLine("World chronicle atomic publication, pagination, privacy and local NPC lore passed");
        }
        finally{dir.Delete(true);}
    }
}
