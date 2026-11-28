using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace MysticEgo.Soul;

public static class WorldSimulationRegistration
{
    public static IServiceCollection AddWorldSimulationHost(this IServiceCollection services,IConfiguration cfg)
    {
        // Explicit startup gate, no storage writes or service registration when disabled.
        if(!cfg.GetValue<bool>("WorldSimulation:Enabled"))return services;
        var path=cfg["WorldAuthority:DatabasePath"];
        if(string.IsNullOrWhiteSpace(path)||!Path.IsPathFullyQualified(path))
            throw new InvalidOperationException("WorldSimulation requires an absolute authority database path.");
        var topology=cfg.GetSection("WorldSimulation:Areas").Get<SimulationArea[]>()??[];
        var passages=cfg.GetSection("WorldSimulation:Passages").Get<SimulationPassage[]>()??[];
        if(topology.Length==0)throw new InvalidOperationException("WorldSimulation requires trusted topology.");
        NpcRoutinePlanner? routines=null;
        if(cfg.GetValue<bool>("WorldSimulation:NpcRoutinesEnabled"))
        {
            var schedules=cfg.GetSection("WorldSimulation:NpcRoutines").Get<NpcRoutine[]>()??[];
            if(schedules.Length==0)throw new InvalidOperationException("Enabled NPC routines require schedules.");
            routines=new NpcRoutinePlanner(topology,passages,schedules);
        }
        NpcInitiativePlanner? initiatives=null;
        if(cfg.GetValue<bool>("WorldSimulation:NpcInitiativeEnabled"))
        {
            var rules=cfg.GetSection("WorldSimulation:NpcInitiatives").Get<NpcInitiativeRule[]>()??[];
            if(rules.Length==0)throw new InvalidOperationException("NPC initiative requires approved rules.");
            initiatives=new NpcInitiativePlanner(rules);
        }
        services.AddSingleton(sp=>new WorldAuthorityStore(path,TimeProvider.System));
        var quests=cfg.GetValue<bool>("WorldSimulation:NpcQuestsEnabled")?
            cfg.GetSection("WorldSimulation:NpcQuests").Get<NpcVisitQuestDefinition[]>()??[]:[];
        var collective=cfg.GetValue<bool>("WorldSimulation:CollectiveQuestsEnabled")?
            cfg.GetSection("WorldSimulation:CollectiveQuests").Get<CollectiveQuestDefinition[]>()??[]:[];
        var events=cfg.GetValue<bool>("WorldSimulation:WorldEventsEnabled")?
            cfg.GetSection("WorldSimulation:WorldEvents").Get<WorldEventDefinition[]>()??[]:[];
        var eras=cfg.GetValue<bool>("WorldSimulation:ErasEnabled")?
            cfg.GetSection("WorldSimulation:Eras").Get<WorldEraDefinition[]>()??[]:[];
        services.AddSingleton(sp=>new WorldSimulationCore(sp.GetRequiredService<WorldAuthorityStore>(),topology,passages,quests,collective,events,eras));
        services.AddSingleton(sp=>new WorldSimulationHost(sp.GetRequiredService<WorldAuthorityStore>(),
            sp.GetRequiredService<WorldSimulationCore>(),TimeProvider.System,routines,initiatives));
        services.AddHostedService(sp=>sp.GetRequiredService<WorldSimulationHost>());
        if(cfg.GetValue<bool>("WorldSimulation:NpcQuestRewardsEnabled"))
        {
            // Existing file-backed SoulEngine is a single-writer service. Require an explicit
            // topology decision; this flag is not distributed locking or a second account store.
            if(!cfg.GetValue<bool>("Soul:ExclusiveWriterConfirmed")||
                cfg["Soul:StoragePath"] is not {Length:>0} soulPath||!Path.IsPathFullyQualified(soulPath))
                throw new InvalidOperationException("NPC quest rewards require exclusive canonical SoulEngine storage.");
            services.AddSingleton(sp=>new NpcQuestRewardReconciler(sp.GetRequiredService<WorldAuthorityStore>(),
                sp.GetRequiredService<SoulEngine>(),TimeProvider.System));
            services.AddHostedService<NpcQuestRewardWorker>();
        }
        return services;
    }
}
