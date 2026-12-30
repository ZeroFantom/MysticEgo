using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MysticEgo.Api.Orchestra;
using MysticEgo.Deployment;
using MysticEgo.Distributed;

internal static class AgentPlatformInventorySmoke
{
    public static void Run()
    {
        var root = Directory.CreateTempSubdirectory("agent-inventory-");
        try
        {
            var config = new ConfigurationBuilder().Build();
            var options = new NodeOptions { DataPath = Path.Combine(root.FullName, "state.db") };
            using var services = new ServiceCollection().AddHttpClient().BuildServiceProvider();
            var clients = services.GetRequiredService<IHttpClientFactory>();
            var registry = new StationRegistry(config, options, clients);
            var network = new ManagedNetwork(new NodeState(options), config, clients, registry);
            var owner = Guid.NewGuid();
            var member = Guid.NewGuid();
            var organization = new ManagedNode(Guid.NewGuid(), "global", "Global", Guid.Empty, owner, null, null,
                "https://fixture.invalid", "native", true, [member]);
            var local = organization with { Id = Guid.NewGuid(), Kind = "local", ParentId = organization.Id };
            var agent = local with { Id = Guid.NewGuid(), Kind = "agent", ParentId = local.Id };
            var audit = agent with { Id = Guid.NewGuid(), Kind = "audit", OwnerId = owner };
            var folder = Directory.CreateDirectory(Path.Combine(root.FullName, "managed"));
            var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            File.WriteAllText(Path.Combine(folder.FullName, "nodes.json"), JsonSerializer.Serialize(new[]{organization,local,agent,audit}, json));
            var machine = new string('a', 64);
            File.WriteAllText(Path.Combine(root.FullName, "stations.json"), JsonSerializer.Serialize(new[]{
                new Station(agent.Id, "desk", ["agent"], true, machine), new Station(audit.Id, "home", ["audit"], true)
            }, json));

            var inventory = new AgentPlatformInventory("linux", "arm64", 8);
            var sample = new StationReport(["agent"], null, Machine: machine, Inventory: inventory);
            registry.CheckIn(agent.Id, sample);
            if (network.Topology(owner,false).Single(x=>x.Node.Id==agent.Id).Report?.Inventory!=inventory ||
                network.Topology(member,false).Single(x=>x.Node.Id==agent.Id).Report?.Inventory!=null ||
                network.Topology(Guid.NewGuid(),false).Any(x=>x.Node.Id==agent.Id))
                throw new Exception("Wrong inventory access scope");
            registry.CheckIn(audit.Id, sample);
            if (registry.Observation(audit.Id)?.Inventory!=null) throw new Exception("Audit inventory accepted");
            registry.CheckIn(agent.Id, sample with { Inventory = inventory with { Platform = "private label" } });
            if (registry.Observation(agent.Id)?.Inventory!=null) throw new Exception("Arbitrary inventory labels accepted");
            foreach (var invalid in new[] { "1.2.preview", "secret", "2.0/other", "1.2.3.4.5", "3.4 ", new string('1', 80) })
            {
                registry.CheckIn(agent.Id, sample with {Inventory = inventory with {ServiceVersion = invalid}});
                if (registry.Observation(agent.Id)?.Inventory != inventory)
                    throw new Exception("Untrusted service version accepted or other fields lost");
            }
            registry.CheckIn(agent.Id, sample with { Inventory = null });
            if (registry.Observation(agent.Id)?.Inventory!=null) throw new Exception("Old client inherited inventory");
            registry.CheckIn(agent.Id, sample);
            registry.SetEnabled(agent.Id,false);
            registry.CheckIn(agent.Id, sample);
            if (registry.Observation(agent.Id)?.Inventory!=null) throw new Exception("Disabled Agent retained inventory");
            Console.WriteLine("PASS: Agent platform inventory and topology access");
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            root.Delete(true);
        }
    }
}
