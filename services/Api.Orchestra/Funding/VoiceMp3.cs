namespace MysticEgo.Api.Orchestra.Funding;

// Require a complete Layer III frame at the start of the stream, after an
// optional ID3v2 tag. This checks framing only, without decoding audio.
internal static class VoiceMp3
{
    public static bool Valid(ReadOnlySpan<byte> audio)
    {
        if (audio.StartsWith("ID3"u8))
        {
            if (audio.Length < 10 || audio[3] is < 2 or > 4 || audio[4] == 0xff) return false;
            var flags = audio[5];
            var reservedMask = audio[3] switch { 2 => 0x3f, 3 => 0x1f, _ => 0x0f };
            if ((flags & reservedMask) != 0) return false;

            // ID3 stores the payload size in four seven-bit bytes. Neither
            // the ten-byte header nor the optional v2.4 footer is counted.
            var size = 0;
            foreach (var b in audio[6..10])
            {
                if (b >= 0x80) return false;
                size = (size << 7) | b;
            }
            var offset = 10 + size;
            if (offset > audio.Length) return false;
            if ((flags & 0x10) != 0)
            {
                var footer = audio[offset..];
                if (footer.Length < 10 || !footer.StartsWith("3DI"u8) ||
                    !footer[3..10].SequenceEqual(audio[3..10])) return false;
                offset += 10;
            }
            audio = audio[offset..];
        }

        if (audio.Length < 4 || audio[0] != 0xff || (audio[1] & 0xe0) != 0xe0) return false;
        var version = (audio[1] >> 3) & 3;
        var layer = (audio[1] >> 1) & 3;
        var rate = audio[2] >> 4;
        var frequency = (audio[2] >> 2) & 3;
        var padding = (audio[2] >> 1) & 1;
        // Reserved fields and free-format streams have no reliable frame size here.
        if (version == 1 || layer != 1 || rate is 0 or 15 || frequency == 3 || (audio[3] & 3) == 2)
            return false;

        ReadOnlySpan<int> mpeg1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
        ReadOnlySpan<int> mpeg2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
        ReadOnlySpan<int> hz = [44100, 48000, 32000];
        var sampleRate = hz[frequency] / (version switch { 3 => 1, 2 => 2, _ => 4 });
        var frameSize = (version == 3 ? 144000 * mpeg1[rate] : 72000 * mpeg2[rate]) / sampleRate + padding;
        return audio.Length >= frameSize;
    }
}
