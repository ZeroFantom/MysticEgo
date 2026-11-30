using System.Buffers.Binary;
using System.Security.Cryptography;

namespace Models.Autorization.Security;

/// <summary>RFC 6238 TOTP (HMAC-SHA1, 30 seconds, six ASCII digits).
/// Only Auth uses the seed. This primitive does not authorize an account or recovery.</summary>
public static class Totp
{
    public const int SeedBytes=20;
    public const int PeriodSeconds=30;

    public static byte[] NewSeed()=>RandomNumberGenerator.GetBytes(SeedBytes);

    public static int Compute(ReadOnlySpan<byte> seed,long counter)
    {
        if(seed.Length!=SeedBytes||counter<0)throw new ArgumentException("Invalid TOTP input");
        Span<byte> message=stackalloc byte[8];
        BinaryPrimitives.WriteInt64BigEndian(message,counter);
        Span<byte> digest=stackalloc byte[20];
        HMACSHA1.HashData(seed,message,digest);
        var offset=digest[^1]&15;
        var value=BinaryPrimitives.ReadInt32BigEndian(digest.Slice(offset,4))&int.MaxValue;
        CryptographicOperations.ZeroMemory(digest);
        return value%1000000;
    }

    // Check all three counters even after a match. If two counters collide, consume the newest.
    public static long? Match(ReadOnlySpan<byte> seed,string? code,DateTimeOffset now)
    {
        if(seed.Length!=SeedBytes||code is not {Length:6}||code.Any(c=>c is <'0' or >'9'))return null;
        var unix=now.ToUnixTimeSeconds();
        if(unix<0)return null;
        var center=unix/PeriodSeconds;
        Span<byte> supplied=stackalloc byte[6];
        Span<byte> expected=stackalloc byte[6];
        for(var i=0;i<6;i++)supplied[i]=(byte)code[i];
        long? match=null;
        for(var counter=Math.Max(0,center-1);counter<=center+1;counter++)
        {
            var value=Compute(seed,counter);
            for(var i=5;i>=0;i--){expected[i]=(byte)('0'+value%10);value/=10;}
            if(CryptographicOperations.FixedTimeEquals(supplied,expected))match=counter;
        }
        CryptographicOperations.ZeroMemory(supplied);
        CryptographicOperations.ZeroMemory(expected);
        return match;
    }
}
