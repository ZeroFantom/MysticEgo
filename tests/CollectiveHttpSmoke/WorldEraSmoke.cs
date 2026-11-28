using MysticEgo.Soul;

internal static class WorldEraSmoke
{
    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("world-eras-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var store=new WorldAuthorityStore(path,TimeProvider.System);
            SimulationArea[] areas=[new("w","town","Town"),new("w","forest","Forest"),new("w","bridge","Bridge")];
            SimulationPassage[] links=[new("w","town","bridge"),new("w","town","forest"),new("w","forest","town")];
            CollectiveQuestDefinition[] groups=[new("repair","keeper","w","forest","Repair")];
            WorldEventDefinition[] events=[new("crisis","w","Broken bridge","town","bridge",0,100,"repair"){PublishChronicle=true}];
            WorldEraDefinition[] eras=[new("w","first",1,"Founding"),new("w","second",2,"Renewal",RequiredResolvedEventId:"crisis"),
                new("w","third",3,"Later",MinimumPreviousTicks:1)];
            var core=new WorldSimulationCore(store,areas,links,collectiveQuests:groups,worldEvents:events,eras:eras);
            var a=Guid.NewGuid();var b=Guid.NewGuid();var q=Guid.NewGuid();
            void Check(bool ok,string label){if(!ok)throw new Exception("World eras: "+label);}
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","A"),new SpawnWorldPlayer("b",b,"w","town","B"),
                new SpawnWorldNpc("keeper","w","town","Keeper",new("keeper","Patient","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),
                new SetSpiritualPermission("a","keeper",true),new SetSpiritualPermission("keeper","a",true),
                new SetSpiritualPermission("b","keeper",true),new SetSpiritualPermission("keeper","b",true)],out var rev),"founding");
            Check(store.ReadWorldEras("w").Single().Ordinal==1,"initial era");
            Check(!core.Apply(rev,[new AdvanceWorldEra("w","first","second")],out _),"crisis gate");
            Check(!core.Apply(rev,[new AdvanceWorldEra("w","first","third")],out _),"skip denied");
            Check(core.Apply(rev,[new OfferCollectiveQuest(q,a,"repair",[new(a,"a"),new(b,"b")]),
                new AcceptCollectiveQuest(q,a),new AcceptCollectiveQuest(q,b),
                new MoveWorldEntity("a","forest"),new MoveWorldEntity("a","town"),
                new MoveWorldEntity("b","forest"),new MoveWorldEntity("b","town"),new CompleteCollectiveQuest(q,a)],out rev),"crisis resolved");
            var before=WorldAuthorityStore.ReadCurrent(path)!.Feed.Snapshot;
            Check(core.Apply(rev,[new AdvanceWorldEra("w","first","second")],out rev),"transition");
            var after=WorldAuthorityStore.ReadCurrent(path)!.Feed.Snapshot;
            Check(after.Placements.Count==before.Placements.Count&&after.NpcRelationshipReceipts.SequenceEqual(before.NpcRelationshipReceipts)&&
                after.CollectiveQuests.Single().State==CollectiveQuestState.Completed,"legacy survives");
            Check(store.ReadWorldEras("w").Count==2&&store.ReadEraChronicle("w",1).Entries.Count==2&&
                store.ReadEraChronicle("w",2).Entries.Count==0,"revision-scoped history");
            Check(!core.Apply(rev,[new AdvanceWorldEra("w","first","second")],out _),"replay denied");
            Check(!core.Apply(rev,[new AdvanceWorldEra("w","second","third")],out _),"minimum duration");
            Check(!store.TryPublish(rev,after with {WorldEras=[]},out _),"history erase denied");
            store=new WorldAuthorityStore(path,TimeProvider.System);
            Check(store.ReadWorldEras("w").Last().Title=="Renewal"&&store.ReadWorldEras("other").Count==0,"restart and world scope");
            Console.WriteLine("World era transition, crisis gate, history boundaries and legacy preservation passed");
        }
        finally{dir.Delete(true);}
    }
}
