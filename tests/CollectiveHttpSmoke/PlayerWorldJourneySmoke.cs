using MysticEgo.Soul;

internal static class PlayerWorldJourneySmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("world-journey-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");var store=new WorldAuthorityStore(path,TimeProvider.System);
            var a=Guid.NewGuid();var b=Guid.NewGuid();
            SimulationArea[] areas=[new("w","town","Town"),new("w","forest","Forest")];
            SimulationPassage[] routes=[new("w","town","forest"),new("w","forest","town")];
            NpcVisitQuestDefinition[] quests=[new("visit","npc","w","forest","Private quest","Visit.")];
            WorldEventDefinition[] events=[new("public","w","Public event","forest","town",0,100){PublishChronicle=true}];
            var core=new WorldSimulationCore(store,areas,routes,quests,worldEvents:events,eras:[new("w","first",1,"Founding")]);
            void Check(bool ok,string label){if(!ok)throw new Exception("Player journey: "+label);}
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","A"),new SpawnWorldPlayer("b",b,"w","town","B"),
                new SpawnWorldNpc("npc","w","town","Keeper",new("npc","Patient","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),new SetSpiritualPermission("a","npc",true),
                new SetSpiritualPermission("npc","a",true),new OfferNpcVisitQuest(Guid.NewGuid(),a,"a","visit")],out var rev),"setup");
            var reader=new WorldPresenceFeedReader(TimeProvider.System);
            var mine=await reader.ReadConfigured(path,null,a);var other=await reader.ReadConfigured(path,null,b);
            Check(mine.Journey?.Quests.Single().Title=="Private quest"&&mine.Journey.Era=="Founding"&&
                mine.Journey.Chronicle.Single().Title=="Public event","own projection");
            Check(other.Journey?.Quests.Count==0&&other.Journey.Chronicle.Count==1,"no other quest disclosure");
            Check((await reader.ReadConfigured(path,null,Guid.NewGuid())).Journey is null,"unplaced account");
            Check(core.Apply(rev,[new SelectWorldEmbodiment(a,null)],out _),"deactivate");
            Check((await reader.ReadConfigured(path,null,a)).Journey is null,"inactive account");
            Console.WriteLine("Player world journey: owner scoping, public history and embodiment isolation passed");
        }
        finally{dir.Delete(true);}
    }
}
