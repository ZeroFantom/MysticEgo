using MysticEgo.Soul;

internal static class DynamicWorldEventSmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("world-event-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");
            var store=new WorldAuthorityStore(path,TimeProvider.System);
            SimulationArea[] areas=[new("w","town","Town"),new("w","bridge","Bridge"),new("w","forest","Forest"),
                new("w","hill","Hill")];
            SimulationPassage[] links=[new("w","town","bridge"),new("w","bridge","town"),
                new("w","town","forest"),new("w","forest","town"),new("w","forest","bridge"),new("w","town","hill")];
            CollectiveQuestDefinition[] groups=[new("repair-v1","keeper","w","forest","Repair")];
            WorldEventDefinition[] events=[new("broken-bridge","w","Broken bridge","town","bridge",0,100,"repair-v1"),
                new("night-gate","w","Night gate","town","hill",1,3)];
            var core=new WorldSimulationCore(store,areas,links,collectiveQuests:groups,worldEvents:events);
            var a=Guid.NewGuid();var b=Guid.NewGuid();var id=Guid.NewGuid();
            void Check(bool ok,string label){if(!ok)throw new Exception("World event: "+label);}
            Check(core.Apply(0,[new SpawnWorldPlayer("a",a,"w","town","A"),new SpawnWorldPlayer("b",b,"w","town","B"),
                new SpawnWorldNpc("keeper","w","town","Keeper",new("keeper","Patient","Brief",[])),
                new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),
                new SetSpiritualPermission("a","keeper",true),new SetSpiritualPermission("keeper","a",true),
                new SetSpiritualPermission("b","keeper",true),new SetSpiritualPermission("keeper","b",true)],out var rev),"setup");
            var state=WorldAuthorityStore.ReadCurrent(path)!;
            Check(state.Feed.Snapshot.WorldEvents.Single(e=>e.Definition.EventId=="broken-bridge").Phase==WorldEventPhase.Active,"active");
            Check(!core.Apply(rev,[new MoveWorldEntity("a","bridge")],out _),"blocked movement");
            var routines=new NpcRoutinePlanner(areas,links,[new("keeper","w",10,[new(0,"bridge","Patrol")])]);
            Check(routines.Plan(state.Feed.Snapshot,0).Single()==new MoveWorldEntity("keeper","forest"),"NPC detour");
            Check(core.Apply(rev,[new OfferCollectiveQuest(id,a,"repair-v1",[new(a,"a"),new(b,"b")]),
                new AcceptCollectiveQuest(id,a),new AcceptCollectiveQuest(id,b),
                new MoveWorldEntity("a","forest"),new MoveWorldEntity("a","town"),
                new MoveWorldEntity("b","forest"),new MoveWorldEntity("b","town"),
                new CompleteCollectiveQuest(id,a)],out rev),"collective resolution");
            state=WorldAuthorityStore.ReadCurrent(path)!;
            Check(state.Feed.Snapshot.WorldEvents.Single(e=>e.Definition.EventId=="broken-bridge") is
                {Phase:WorldEventPhase.Resolved,ResolvedByQuestId:var resolved}&&resolved==id,"resolution receipt");
            Check(core.Apply(rev,[new MoveWorldEntity("a","bridge"),new MoveWorldEntity("a","town")],out rev),"reopened");
            store=new WorldAuthorityStore(path,TimeProvider.System);
            var changed=new WorldSimulationCore(store,areas,links,collectiveQuests:groups);
            Check(!changed.Apply(rev,[new MoveWorldEntity("a","hill")],out _),"configuration removal denied");
            core=new WorldSimulationCore(store,areas,links,collectiveQuests:groups,worldEvents:events);
            using var host=new WorldSimulationHost(store,core,TimeProvider.System);
            using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(20));
            await host.StartAsync(default);
            try
            {
                while(!host.Running)await Task.Delay(10,timeout.Token);
                Check((await host.Submit(rev,[new SelectWorldEmbodiment(a,"a")]).WaitAsync(timeout.Token)).Applied,"arm host");
                async Task<WorldAuthorityRevision> WaitPhase(WorldEventPhase phase)
                {
                    while(true)
                    {
                        var current=WorldAuthorityStore.ReadCurrent(path)!;
                        if(current.Feed.Snapshot.WorldEvents.Single(e=>e.Definition.EventId=="night-gate").Phase==phase)return current;
                        await Task.Delay(20,timeout.Token);
                    }
                }
                state=await WaitPhase(WorldEventPhase.Active);
                Check(WorldEventPolicy.Blocks(state.Feed.Snapshot.WorldEvents,"w","town","hill",state.Feed.SimulationTick),"scheduled activation");
                state=await WaitPhase(WorldEventPhase.Expired);
                Check(!WorldEventPolicy.Blocks(state.Feed.Snapshot.WorldEvents,"w","town","hill",state.Feed.SimulationTick),"timed expiry");
                Check(state.Feed.Snapshot.WorldEvents.Single(e=>e.Definition.EventId=="broken-bridge").Phase==WorldEventPhase.Resolved,"resolved survives ticks");
            }
            finally{await host.StopAsync(default);}
            Console.WriteLine("World events: timed phases, directed blockade, NPC detour, collective resolution and restart passed");
        }
        finally{dir.Delete(true);}
    }
}
