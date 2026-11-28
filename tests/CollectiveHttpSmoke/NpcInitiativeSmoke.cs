using MysticEgo.Soul;

internal static class NpcInitiativeSmoke
{
    private sealed class Clock(DateTimeOffset now):TimeProvider
    {
        public DateTimeOffset Now=now;
        public override DateTimeOffset GetUtcNow()=>Now;
    }
    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("npc-initiative-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var clock=new Clock(DateTimeOffset.UtcNow);
            var store=new WorldAuthorityStore(path,clock);
            var core=new WorldSimulationCore(store,[new("w","town","Town"),new("w","forest","Forest")],
                [new("w","town","forest"),new("w","forest","town")]);
            var a=Guid.NewGuid();var b=Guid.NewGuid();
            var planner=new NpcInitiativePlanner([new("greet","npc","w","town","Welcome, traveler.")]);
            void Check(bool ok,string label){if(!ok)throw new Exception("NPC initiative: "+label);}
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","Hero"),new SpawnWorldPlayer("b",b,"w","town","Other"),
                new SpawnWorldNpc("npc","w","town","Keeper",new("npc","Patient","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),
                new SetSpiritualPermission("npc","a",true),new SetSpiritualPermission("a","npc",true)],out var rev),"setup");
            Check(!planner.Step(store,rev),"default denied");
            Check(!core.Apply(rev,[new SetNpcInitiativeConsent(b,"a","npc",true)],out _),"wrong owner");
            Check(core.Apply(rev,[new SetNpcInitiativeConsent(a,"a","npc",true)],out rev),"consent");
            var old=rev;
            Check(core.Apply(rev,[new MoveWorldEntity("a","forest")],out rev),"move");
            Check(!planner.Step(store,old)&&!planner.Step(store,rev),"stale and remote denied");
            Check(core.Apply(rev,[new MoveWorldEntity("a","town")],out rev),"return");
            Check(planner.Step(store,rev),"one committed initiative");
            Check(!planner.Step(store,rev),"duplicate tick");
            Check(store.InitiativeHistory(a).Single().Text=="Welcome, traveler."&&store.InitiativeHistory(b).Count==0,"private inbox");
            store=new WorldAuthorityStore(path,clock);
            core=new WorldSimulationCore(store,[new("w","town","Town"),new("w","forest","Forest")],
                [new("w","town","forest"),new("w","forest","town")]);
            Check(!planner.Step(store,rev)&&store.InitiativeHistory(a).Count==1,"restart dedup");
            Check(core.Apply(rev,[new SetNpcInitiativeConsent(a,"a","npc",false)],out rev),"revoke");
            Check(!planner.Step(store,rev),"revoked");
            clock.Now=clock.Now.AddSeconds(16);
            Check(store.InitiativeHistory(a).Count==0&&!planner.Step(store,rev),"stale unavailable");
            Console.WriteLine("NPC initiative consent, revision, location, private history and restart checks passed");
        }
        finally{dir.Delete(true);}
    }
}
