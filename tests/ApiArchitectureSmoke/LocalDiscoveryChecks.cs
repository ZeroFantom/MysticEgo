using System.Net;
using Microsoft.Extensions.Configuration;
using MysticEgo.Api.Local;
using MysticEgo.Distributed;

internal static class LocalDiscoveryChecks
{
    internal static void Run(Action<bool, string> check)
    {
        var config = new ConfigurationManager();
        var node = new NodeOptions { Managed = true, Kind = NodeKind.Local, GlobalId = Guid.NewGuid().ToString() };
        check(LocalDiscovery.ShouldAdvertise(node, config), "Managed Local advertises a presence hint");
        config["LocalDiscovery:Enabled"] = "false";
        check(!LocalDiscovery.ShouldAdvertise(node, config), "Administrator can disable Local presence");
        config["LocalDiscovery:Enabled"] = "true";
        node.Managed = false;
        check(!LocalDiscovery.ShouldAdvertise(node, config), "Unmanaged nodes remain silent");
        node.Managed = true;
        node.Kind = NodeKind.Global;
        check(!LocalDiscovery.ShouldAdvertise(node, config), "Global remains silent");
        node.Kind = NodeKind.Local;
        foreach (var id in new[] { null, "invalid", Guid.Empty.ToString() })
        {
            node.GlobalId = id;
            check(!LocalDiscovery.ShouldAdvertise(node, config), "Local requires a Global ID");
        }
        foreach (var ip in new[] { "10.1.1.1", "172.16.0.1", "172.31.255.1", "192.168.1.1" })
            check(LocalDiscovery.IsLan(IPAddress.Parse(ip)), "RFC1918 interface " + ip);
        foreach (var ip in new[] { "127.0.0.1", "0.0.0.0", "169.254.1.2", "172.15.0.1", "172.32.0.1", "8.8.8.8", "fd00::1", "::ffff:10.1.1.1" })
            check(!LocalDiscovery.IsLan(IPAddress.Parse(ip)), "Skip non-LAN interface " + ip);
        check(LocalDiscovery.HopLimit == 1 && LocalDiscovery.Group.Equals(IPEndPoint.Parse("239.255.52.10:45210"))
            && LocalDiscovery.Signal.Span.SequenceEqual("MYSTICEGO_LOCAL_V1"u8), "One-hop anonymous Local presence protocol");
    }
}
