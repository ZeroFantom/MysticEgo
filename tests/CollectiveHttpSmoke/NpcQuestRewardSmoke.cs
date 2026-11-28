using Microsoft.Extensions.Configuration;
using MysticEgo.Soul;

internal static class NpcQuestRewardSmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("npc-quest-rewards-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var cfg=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>
            {["Soul:StoragePath"]=Path.Combine(dir.FullName,"souls")}).Build();
            var store=new WorldAuthorityStore(path,TimeProvider.System);
            var souls=new SoulEngine(cfg);
            SimulationArea[] areas=[new("w","town","Town"),new("w","forest","Forest")];
            SimulationPassage[] links=[new("w","town","forest"),new("w","forest","town")];
            NpcVisitQuestDefinition[] defs=[new("visit","npc","w","forest","Visit","Return.")];
            var core=new WorldSimulationCore(store,areas,links,defs);
            var a=Guid.NewGuid();var other=Guid.NewGuid();var id=Guid.NewGuid();
            var reconciler=new NpcQuestRewardReconciler(store,souls,TimeProvider.System);
            void Check(bool ok,string label){if(!ok)throw new Exception("NPC rewards: "+label);}
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","Hero"),
                new SpawnWorldPlayer("b",other,"w","town","Other"),
                new SpawnWorldNpc("npc","w","town","Keeper",new("npc","Patient","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(other,"b"),
                new SetSpiritualPermission("a","npc",true),new SetSpiritualPermission("npc","a",true),
                new OfferNpcVisitQuest(id,a,"a","visit"),new AcceptNpcVisitQuest(id,a)],out var rev),"setup");
            await souls.Register(other.ToString("D"),default);
            Check(await reconciler.RunOnce()==0,"unfinished no reward");
            Check(core.Apply(rev,[new MoveWorldEntity("a","forest"),new MoveWorldEntity("a","town"),
                new CompleteNpcVisitQuest(id,a)],out rev),"complete");
            Check(await reconciler.RunOnce()==0&&await souls.Get(a.ToString("D"),default) is null,"never creates soul");
            await souls.Register(a.ToString("D"),default);
            await souls.Quest(a.ToString("D"),new("water","вода проверка"),default);
            var before=GameProgress.Calculate((await souls.Get(a.ToString("D"),default))!).Experience;
            Check(before==GameProgress.ExperienceFor(1),"existing progress");
            var results=await Task.WhenAll(reconciler.RunOnce(),reconciler.RunOnce());
            Check(results.Sum()==1,"concurrent reconciliation once");
            var profile=(await souls.Get(a.ToString("D"),default))!;
            Check(profile.NpcVisitRewardReceipts.Single()==id&&GameProgress.Calculate(profile).Experience==before+40,"canonical XP");
            Check(GameProgress.Calculate((await souls.Get(other.ToString("D"),default))!).Experience==0,"account isolation");
            souls=new SoulEngine(cfg);store=new WorldAuthorityStore(path,TimeProvider.System);
            reconciler=new NpcQuestRewardReconciler(store,souls,TimeProvider.System);
            Check(await reconciler.RunOnce()==0,"restart no duplicate");
            await souls.Remember(a.ToString("D"),new("game","receipt preservation"),default);
            Check(GameProgress.Calculate((await souls.Get(a.ToString("D"),default))!).Experience==before+40,"other writes preserve reward");
            Console.WriteLine("NPC quest reward reconciliation, canonical XP, restart and isolation passed");
        }
        finally{dir.Delete(true);}
    }
}
