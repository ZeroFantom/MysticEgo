using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Local;

// A hint for the account screen. No endpoint, identity, login or grant is advertised.
internal sealed class LocalDiscovery : BackgroundService
{
    internal static readonly IPEndPoint Group = new(IPAddress.Parse("239.255.52.10"), 45210);
    internal static readonly ReadOnlyMemory<byte> Signal = "MYSTICEGO_LOCAL_V1"u8.ToArray();
    internal const int HopLimit = 1;

    internal static bool ShouldAdvertise(NodeOptions node, IConfiguration config) =>
        node.Kind == NodeKind.Local && node.Managed &&
        Guid.TryParse(node.GlobalId, out var global) && global != Guid.Empty &&
        (config["LocalDiscovery:Enabled"] is not string value || bool.TryParse(value, out var enabled) && enabled);

    internal static bool IsLan(IPAddress address) =>
        address.AddressFamily == AddressFamily.InterNetwork &&
        !IPAddress.IsLoopback(address) && ClubLan.PrivateAddress(address);

    private static bool NetworkUnavailable(Exception ex) =>
        ex is NetworkInformationException or SocketException or NotSupportedException or IOException or UnauthorizedAccessException;

    private static IEnumerable<IPAddress> LanAddresses()
    {
        foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces())
        {
            UnicastIPAddressInformationCollection addresses;
            try
            {
                if (adapter.OperationalStatus != OperationalStatus.Up || !adapter.SupportsMulticast ||
                    adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                    !adapter.Supports(NetworkInterfaceComponent.IPv4)) continue;
                addresses = adapter.GetIPProperties().UnicastAddresses;
            }
            catch (Exception ex) when (NetworkUnavailable(ex)) { continue; }
            foreach (var address in addresses)
                if (IsLan(address.Address)) yield return address.Address;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        do
        {
            try
            {
                foreach (var address in LanAddresses())
                {
                    if (stoppingToken.IsCancellationRequested) return;
                    try
                    {
                        using var sender = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
                        sender.Bind(new IPEndPoint(address, 0));
                        sender.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.MulticastInterface, address.GetAddressBytes());
                        sender.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.MulticastTimeToLive, HopLimit);
                        await sender.SendToAsync(Signal, SocketFlags.None, Group, stoppingToken);
                    }
                    catch (Exception ex) when (NetworkUnavailable(ex)) { /* Try the other interfaces. */ }
                }
            }
            catch (Exception ex) when (NetworkUnavailable(ex)) { /* Offline. Re-enumerate on the next tick. */ }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
