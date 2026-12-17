using Models.Commands;
using MysticEgo.Distributed;
using System.Buffers.Binary;
using System.Security.Claims;
using System.Text;
using System.Text.Json;

internal static class OpenRgbSmoke
{
    private static void Check(bool success, string message)
    {
        if (!success) throw new Exception("OpenRGB: " + message);
    }

    public static async Task Run()
    {
        var policy = new NodeAccessPolicy(new NodeOptions());
        Check(!policy.SensitiveAllowed(new ClaimsPrincipal(), "rgb.set", false), "confirmation required");
        var missing = new OpenRgbService(() => false, _ => throw new Exception("unexpected connection"));
        Check(!(await missing.Inspect("owner", default)).installed, "missing installation");
        var offline = new OpenRgbService(() => true, _ => throw new IOException());
        Check(await offline.Inspect("owner", default) is { installed: true, available: false }, "installation alone is not readiness");

        var malformed = new OpenRgbService(() => true, _ => Task.FromResult<Stream>(new MemoryStream()));
        Check(!(await malformed.Inspect("owner", default)).available, "truncated SDK reply");
        var server = new Server();
        var service = new OpenRgbService(() => true, _ => Task.FromResult<Stream>(new Connection(server)));
        var status = await service.Inspect("owner", default);
        Check(status.available && status.devices.Length == 2 && !JsonSerializer.Serialize(status).Contains("private"), "discovery");
        string target = status.devices[1].device;
        Task<CommandResult> Request(string color, string actor = "owner", string zone = "1") =>
            service.Set(new CommandContext
            {
                CommandId = CommandId.FromName("rgb.set"), ExecutionId = Guid.NewGuid(), CallerLogin = actor,
                NamedArgs = new Dictionary<string, object?> { ["device"] = target, ["zone"] = zone, ["color"] = color }
            }, default);
        var legacy = await service.Set(new CommandContext
        {
            CommandId = CommandId.FromName("rgb.set"), ExecutionId = Guid.NewGuid(), CallerLogin = "owner", RawArgs = "#123456"
        }, default);
        Check(!legacy.Success && !(await Request("#123456", "")).Success && !(await Request("#123456", zone: "-1")).Success,
            "legacy broadcast, missing caller and negative zones denied");
        server.Duplicate = true;
        Check(!(await service.Inspect("owner", default)).available && !(await Request("#123456")).Success, "ambiguous identity");
        server.Duplicate = false;
        server.OtherMode = true;
        Check(!(await service.Inspect("owner", default)).available && !(await Request("#123456")).Success, "no forced mode switch");
        server.OtherMode = false;
        server.Reordered = true;
        Check(!(await Request("#123456")).Success && server.Writes == 0, "stale index rejected");
        server.Reordered = false;
        server.ChangeBeforeWrite = true;
        Check(!(await Request("#123456")).Success && server.Writes == 0, "hotplug on preflight");
        server.ChangeBeforeWrite = false;

        Check((await Request("#123456")).Success && server.Colors.SequenceEqual(new uint[] { 0x563412, 0x563412 }), "zone RGB order");
        Check((await service.Inspect("owner", default)).devices[1].zones[1].canRestore, "owner restore");
        Check(!(await Request("restore", "other")).Success && server.Writes == 1, "other caller denied");
        Check((await Request("#ABCDEF")).Success && (await Request("restore")).Success &&
            server.Colors.SequenceEqual(new uint[] { 0x112233, 0xAABBCC }), "first snapshot retained across writes");
        Check(!(await Request("restore")).Success, "one-shot restore");
        Check((await Request("#654321")).Success, "set before outside change");
        server.Colors[0] = 123;
        Check(!(await Request("restore")).Success && server.Writes == 4, "external change preserved");
        server.Ignore = true;
        Check((await Request("#FEDCBA")).ErrorCode == "rgb_unverified" && server.Writes == 5, "no retry of unverified write");
        server.Ignore = false;
        Check((await Request("#FFFF00")).Success, "begin second session");
        server.Ignore = true;
        Check(!(await Request("#FFFFFF")).Success, "rejected update");
        server.Ignore = false;
        Check((await Request("restore")).Success && server.Colors[0] == 123, "undo point survives rejected update");
        Console.WriteLine("PASS OpenRGB SDK v4 simulated device identity, per-zone write, readback and restore");
    }

    private sealed class Server
    {
        internal bool Duplicate, OtherMode, Reordered, ChangeBeforeWrite, Ignore;
        internal int Writes;
        internal uint[] Colors = [0x112233, 0xAABBCC];
    }

    // In-memory duplex SDK fixture. No sockets, binaries or real hardware.
    private sealed class Connection(Server server) : MemoryStream
    {
        private int reads;
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> packet, CancellationToken ct = default)
        {
            using var r = new BinaryReader(new MemoryStream(packet.ToArray()));
            Check(r.ReadBytes(4).SequenceEqual("ORGB"u8.ToArray()), "signature");
            int index = r.ReadInt32(), op = r.ReadInt32(), size = r.ReadInt32();
            Check(size == packet.Length - 16, "packet size");
            switch (op)
            {
                case 50: return ValueTask.CompletedTask;
                case 1051:
                    Check(index == 1 && size == 18 && r.ReadInt32() == size && r.ReadInt32() == 1 && r.ReadUInt16() == 2,
                        "only zone 1 of controller 1 may be written");
                    server.Writes++;
                    if (!server.Ignore) server.Colors = [r.ReadUInt32(), r.ReadUInt32()];
                    return ValueTask.CompletedTask;
                case 0: case 1: case 40: break;
                default: throw new Exception("Unexpected SDK operation " + op);
            }
            byte[] data = op switch { 40 => [4, 0, 0, 0], 0 => [2, 0, 0, 0], _ => Describe(index) };
            SetLength(0);
            Write(packet.Span[..12]);
            Write(BitConverter.GetBytes(data.Length));
            Write(data);
            Position = 0;
            return ValueTask.CompletedTask;
        }

        private byte[] Describe(int index)
        {
            using var buffer = new MemoryStream();
            using var w = new BinaryWriter(buffer);
            void Text(string s)
            {
                byte[] bytes = Encoding.UTF8.GetBytes(s + "\0");
                w.Write((ushort)bytes.Length);
                w.Write(bytes);
            }
            reads++;
            int identity = server.Duplicate ? 1 : server.Reordered || server.ChangeBeforeWrite && reads >= 3 ? 1 - index : index;
            w.Write(0); w.Write(6);
            Text("Mouse"); Text("Vendor"); Text(""); Text(""); Text($"private-{identity}"); Text("");
            w.Write((ushort)1); w.Write(0); Text(server.OtherMode ? "Cycle" : "Direct");
            w.Write(0); w.Write(32); w.Write(new byte[36]); w.Write(1); w.Write((ushort)0);
            w.Write((ushort)2);
            foreach (int count in new[] { 1, 2 })
            {
                Text("Zone " + count); w.Write(1); w.Write(count); w.Write(count); w.Write(count);
                w.Write((ushort)0); w.Write((ushort)0);
            }
            w.Write((ushort)3);
            for (int i = 0; i < 3; i++) { Text("LED " + i); w.Write(i); }
            w.Write((ushort)3); w.Write(0x012345);
            foreach (uint value in server.Colors) w.Write(value);
            byte[] bytes = buffer.ToArray();
            BinaryPrimitives.WriteInt32LittleEndian(bytes, bytes.Length);
            return bytes;
        }
    }
}
