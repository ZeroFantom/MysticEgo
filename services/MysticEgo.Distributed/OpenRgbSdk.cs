using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace MysticEgo.Distributed;

/// <summary>OpenRGB SDK v4. Only the local server and the addressed UpdateZoneLEDs write are supported.</summary>
internal sealed class OpenRgbSdk(Stream stream, CancellationToken ct)
{
    internal sealed record Zone(string Name, int Start, int Count);
    internal sealed record Device(int Index, string Key, string? Identity, string Name, string Mode,
        bool Direct, Zone[] Zones, uint[] Colors);

    private static readonly byte[] SessionKey = RandomNumberGenerator.GetBytes(32);
    private static readonly byte[] ProtocolVersion = [4, 0, 0, 0];

    internal static async Task<Stream> Connect(CancellationToken ct)
    {
        var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        try
        {
            await socket.ConnectAsync(IPAddress.Loopback, 6742, ct);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    private async Task Send(int index, int operation, byte[] payload)
    {
        var packet = new byte[16 + payload.Length];
        "ORGB"u8.CopyTo(packet);
        BinaryPrimitives.WriteInt32LittleEndian(packet.AsSpan(4), index);
        BinaryPrimitives.WriteInt32LittleEndian(packet.AsSpan(8), operation);
        BinaryPrimitives.WriteInt32LittleEndian(packet.AsSpan(12), payload.Length);
        payload.CopyTo(packet, 16);
        await stream.WriteAsync(packet, ct);
    }

    private async Task<byte[]> Query(int index, int operation, byte[] request)
    {
        await Send(index, operation, request);
        var header = new byte[16];
        await stream.ReadExactlyAsync(header, ct);
        int length = BinaryPrimitives.ReadInt32LittleEndian(header.AsSpan(12));
        // A device list change notification must also abort any pending write.
        if (!header.AsSpan(0, 4).SequenceEqual("ORGB"u8) ||
            BinaryPrimitives.ReadInt32LittleEndian(header.AsSpan(4)) != index ||
            BinaryPrimitives.ReadInt32LittleEndian(header.AsSpan(8)) != operation ||
            length is < 4 or > 1_048_576)
            throw new InvalidDataException();
        var result = new byte[length];
        await stream.ReadExactlyAsync(result, ct);
        return result;
    }

    internal async Task<Device[]> Discover()
    {
        var version = await Query(0, 40, ProtocolVersion);
        if (version.Length != 4 || BinaryPrimitives.ReadInt32LittleEndian(version) < 4)
            throw new InvalidDataException();
        await Send(0, 50, "MysticEgo\0"u8.ToArray());
        var countPacket = await Query(0, 0, []);
        int count = BinaryPrimitives.ReadInt32LittleEndian(countPacket);
        if (countPacket.Length != 4 || count is < 0 or > 32) throw new InvalidDataException();
        var devices = new Device[count];
        for (int i = 0; i < count; i++) devices[i] = await Read(i);
        return devices;
    }

    internal async Task<Device> Read(int index) => Parse(index, await Query(index, 1, ProtocolVersion));

    internal Task WriteZone(int index, int zone, uint[] colors)
    {
        if (index < 0 || zone < 0 || colors.Length is < 1 or > 4096) throw new InvalidDataException();
        var data = new byte[10 + colors.Length * 4];
        BinaryPrimitives.WriteInt32LittleEndian(data, data.Length);
        BinaryPrimitives.WriteInt32LittleEndian(data.AsSpan(4), zone);
        BinaryPrimitives.WriteUInt16LittleEndian(data.AsSpan(8), (ushort)colors.Length);
        for (int i = 0; i < colors.Length; i++)
            BinaryPrimitives.WriteUInt32LittleEndian(data.AsSpan(10 + 4 * i), colors[i]);
        return Send(index, 1051, data);
    }

    private static Device Parse(int index, byte[] data)
    {
        using var r = new BinaryReader(new MemoryStream(data));
        int Count(int max)
        {
            int value = r.ReadUInt16();
            return value <= max ? value : throw new InvalidDataException();
        }
        void Skip(int n)
        {
            if (n > data.Length - r.BaseStream.Position) throw new InvalidDataException();
            r.BaseStream.Position += n;
        }
        string Field()
        {
            int length = Count(4096);
            int start = (int)r.BaseStream.Position;
            Skip(length);
            if (length == 0 || data[start + length - 1] != 0) throw new InvalidDataException();
            return Encoding.UTF8.GetString(data, start, length - 1);
        }
        static string Label(string value) => new(value.Where(c => !char.IsControl(c)).Take(96).ToArray());

        if (r.ReadInt32() != data.Length) throw new InvalidDataException();
        Skip(4); // controller type
        string name = Field();
        _ = Field(); // vendor
        _ = Field(); // description
        _ = Field(); // firmware
        string serial = Field(), location = Field();
        string? identity = string.IsNullOrWhiteSpace(serial) && string.IsNullOrWhiteSpace(location)
            ? null : Convert.ToHexString(HMACSHA256.HashData(SessionKey, Encoding.UTF8.GetBytes($"{serial.Length}:{serial}{location}")));
        int modes = Count(128), active = r.ReadInt32();
        string mode = "";
        bool direct = false;
        for (int i = 0; i < modes; i++)
        {
            string label = Field();
            Skip(4); // mode value
            uint flags = r.ReadUInt32();
            Skip(36); // speed, brightness, color limits and direction in v4
            uint colorMode = r.ReadUInt32();
            Skip(4 * Count(4096));
            if (i != active) continue;
            mode = Label(label);
            direct = label.Equals("Direct", StringComparison.OrdinalIgnoreCase) &&
                     (flags & (1u << 5)) != 0 && colorMode == 1;
        }

        var zones = new Zone[Count(64)];
        int offset = 0;
        for (int i = 0; i < zones.Length; i++)
        {
            string label = Field();
            Skip(12); // type, minimum and maximum LED counts
            int size = r.ReadInt32();
            if (size is < 0 or > 4096) throw new InvalidDataException();
            zones[i] = new(Label(label), offset, size);
            offset += size;
            Skip(r.ReadUInt16()); // matrix map, including dimensions
            int segments = Count(256);
            for (int j = 0; j < segments; j++) { _ = Field(); Skip(12); }
        }
        int leds = Count(4096);
        for (int i = 0; i < leds; i++) { _ = Field(); Skip(4); }
        int colors = Count(4096);
        // Bind a session target to the entire descriptor and layout, excluding live LED colors.
        // Serial numbers and USB paths stay local. The SDK's transient index is never the identifier.
        // Replace the verified size prefix with the server index, invalidating a stale selection after reordering.
        BinaryPrimitives.WriteInt32LittleEndian(data, index);
        string key = Convert.ToHexString(HMACSHA256.HashData(SessionKey, data.AsSpan(0, (int)r.BaseStream.Position)));
        uint[] values = new uint[colors];
        for (int i = 0; i < colors; i++) values[i] = r.ReadUInt32() & 0x00ffffff;
        if (r.BaseStream.Position != data.Length) throw new InvalidDataException();
        return new(index, key, identity, Label(name), mode,
            direct && offset == leds && leds == colors, zones, values);
    }
}
