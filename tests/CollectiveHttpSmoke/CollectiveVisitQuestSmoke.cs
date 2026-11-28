using MysticEgo.Soul;
using Microsoft.Extensions.Configuration;

internal static class CollectiveVisitQuestSmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("collective-quest-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var cfg=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>
                {["Soul:StoragePath"]=Path.Combine(dir.FullName,"souls")}).Build();
            var souls=new SoulEngine(cfg);
            var store=new WorldAuthorityStore(path,TimeProvider.System);
            SimulationArea[] areas=[new("w","town","Town"),new("w","forest","Forest")];
            SimulationPassage[] links=[new("w","town","forest"),new("w","forest","town")];
            CollectiveQuestDefinition[] definitions=[new("expedition","keeper","w","forest","Expedition")];
            var core=new WorldSimulationCore(store,areas,links,collectiveQuests:definitions);
            var a=Guid.NewGuid();var b=Guid.NewGuid();var outsider=Guid.NewGuid();var id=Guid.NewGuid();
            void Check(bool ok,string label){if(!ok)throw new Exception("Collective quest: "+label);}
            foreach(var account in new[]{a,b,outsider})await souls.Register(account.ToString("D"),default);
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","A"),new SpawnWorldPlayer("b",b,"w","town","B"),
                new SpawnWorldNpc("keeper","w","town","Keeper",new("keeper","Patient","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),
                new SetSpiritualPermission("a","keeper",true),new SetSpiritualPermission("keeper","a",true),
                new SetSpiritualPermission("b","keeper",true),new SetSpiritualPermission("keeper","b",true),
                new OfferCollectiveQuest(id,a,"expedition",[new(a,"a"),new(b,"b")])],out var rev),"offer");
            Check(!core.Apply(rev,[new AcceptCollectiveQuest(id,outsider)],out _),"outsider denied");
            Check(core.Apply(rev,[new AcceptCollectiveQuest(id,a),new MoveWorldEntity("a","forest"),new MoveWorldEntity("a","town"),
                new AcceptCollectiveQuest(id,b)],out rev),"individual consent");
            Check(!core.Apply(rev,[new CompleteCollectiveQuest(id,a)],out _),"no early contribution");
            Check(core.Apply(rev,[new MoveWorldEntity("a","forest"),new MoveWorldEntity("a","town")],out rev),"first contribution");
            Check(!core.Apply(rev,[new CompleteCollectiveQuest(id,a)],out _),"no free rider");
            Check(core.Apply(rev,[new MoveWorldEntity("b","forest")],out rev),"second contribution");
            Check(!core.Apply(rev,[new CompleteCollectiveQuest(id,a)],out _),"everyone must return");
            Check(core.Apply(rev,[new MoveWorldEntity("b","town")],out rev),"return");
            Check(!core.Apply(rev,[new CompleteCollectiveQuest(id,b)],out _),"leader turn-in");
            Check(core.Apply(rev,[new CompleteCollectiveQuest(id,a)],out rev),"complete");
            Check(!core.Apply(rev,[new CompleteCollectiveQuest(id,a)],out _),"no duplicate");
            var state=WorldAuthorityStore.ReadCurrent(path)!.Feed.Snapshot;
            Check(state.CollectiveQuests.Single().Members.All(m=>m.Contributed)&&state.NpcRelationships.Count==2,"individual outcomes");
            store=new WorldAuthorityStore(path,TimeProvider.System);
            var reconcile=new NpcQuestRewardReconciler(store,souls,TimeProvider.System);
            Check(await reconcile.RunOnce()==2&&await reconcile.RunOnce()==0,"one reward each");
            foreach(var account in new[]{a,b,outsider})
                Check(GameProgress.Calculate((await souls.Get(account.ToString("D"),default))!).Experience==
                    (account==outsider?0:40),"XP isolation");
            Console.WriteLine("Collective quest membership, individual contribution, atomic completion and XP passed");
        }
        finally{dir.Delete(true);}
    }
}
