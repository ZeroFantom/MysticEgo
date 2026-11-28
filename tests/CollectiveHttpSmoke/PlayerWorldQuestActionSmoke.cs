using MysticEgo.Soul;

internal static class PlayerWorldQuestActionSmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("world-player-action-");
        try
        {
            var path=Path.Combine(dir.FullName,"world.db");var store=new WorldAuthorityStore(path,TimeProvider.System);
            var a=Guid.NewGuid();var b=Guid.NewGuid();var q=Guid.NewGuid();
            var core=new WorldSimulationCore(store,[new("w","town","Town"),new("w","forest","Forest")],
                [new("w","town","forest"),new("w","forest","town")],
                [new("visit","npc","w","forest","Visit","Return.")]);
            void Check(bool ok,string label){if(!ok)throw new Exception("Player quest action: "+label);}
            using var host=new WorldSimulationHost(store,core,TimeProvider.System);
            using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(25));
            await host.StartAsync(default);
            try
            {
                while(!host.Running)await Task.Delay(10,timeout.Token);
                Check(!(await host.SubmitPlayerQuest(a,1,q,"individual","accept")).Applied,"unarmed denied");
                var result=await host.Submit(0,[new SpawnWorldPlayer("a",a,"w","town","A"),
                    new SpawnWorldPlayer("b",b,"w","town","B"),new SpawnWorldNpc("npc","w","town","Keeper",new("npc","Patient","Brief",[])),
                    new SelectWorldEmbodiment(a,"a"),new SelectWorldEmbodiment(b,"b"),new SetSpiritualPermission("a","npc",true),
                    new SetSpiritualPermission("npc","a",true),new OfferNpcVisitQuest(q,a,"a","visit")]).WaitAsync(timeout.Token);
                Check(result.Applied,"seed");
                var rev=result.Revision;
                Check(!(await host.SubmitPlayerQuest(b,rev,q,"individual","accept").WaitAsync(timeout.Token)).Applied,"wrong owner");
                Check(!(await host.SubmitPlayerQuest(a,rev,q,"individual","grant")).Applied,"unsupported action");
                result=await host.SubmitPlayerQuest(a,rev,q,"individual","accept").WaitAsync(timeout.Token);
                Check(result.Applied,"accepted");
                Check(!(await host.SubmitPlayerQuest(a,rev,q,"individual","cancel")).Applied,"stale denied");
                Check(!(await host.SubmitPlayerQuest(a,result.Revision,q,"individual","complete").WaitAsync(timeout.Token)).Applied,"no objective");
                Check(WorldAuthorityStore.ReadCurrent(path)!.Feed.Snapshot.NpcVisitQuests.Single().State==NpcQuestState.Active,"no fake completion");
            }
            finally{await host.StopAsync(default);}
            Console.WriteLine("Authenticated quest action mapping: ownership, stale revision, no arbitrary grant passed");
        }
        finally{dir.Delete(true);}
    }
}
