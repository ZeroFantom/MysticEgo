using System.Globalization;
using System.Security.Cryptography;
using OtpNet;

namespace Models.Autorization.Security;

/// <summary>RFC 6238 TOTP via Otp.NET (HOTP counter = Unix time / 30).
/// Keep the existing six-digit SHA1 profile and all-window constant-time comparison.
/// The durable factor ledger, not this library, provides replay prevention.</summary>
public static class Totp
{
    public const int SeedBytes=20;
    public const int PeriodSeconds=30;

    public static byte[] NewSeed()=>RandomNumberGenerator.GetBytes(SeedBytes);

    // Otp.NET's default InMemoryKey copies the key. Use its key-provider
    // extension point with a bounded lifetime and clear our copy deterministically.
    private sealed class EphemeralKey(ReadOnlySpan<byte> seed):IKeyProvider,IDisposable
    {
        private readonly byte[] key=seed.ToArray();
        private bool disposed;
        public byte[] ComputeHmac(OtpHashMode mode,byte[] data)
        {
            ObjectDisposedException.ThrowIf(disposed,this);
            if(mode!=OtpHashMode.Sha1)throw new InvalidOperationException("Unexpected TOTP hash profile.");
            return HMACSHA1.HashData(key,data);
        }
        public void Dispose()
        {
            CryptographicOperations.ZeroMemory(key);
            disposed=true;
        }
    }

    public static int Compute(ReadOnlySpan<byte> seed,long counter)
    {
        if(seed.Length!=SeedBytes||counter<0)throw new ArgumentException("Invalid TOTP input");
        using var key=new EphemeralKey(seed);
        return int.Parse(new Hotp(key,OtpHashMode.Sha1,6).ComputeHOTP(counter),CultureInfo.InvariantCulture);
    }

    // Check every counter and choose the newest if multiple windows collide.
    // Avoid the library's first-match verifier, since the ledger consumes a monotonic counter.
    public static long? Match(ReadOnlySpan<byte> seed,string? code,DateTimeOffset now)
    {
        if(seed.Length!=SeedBytes||code is not {Length:6}||code.Any(c=>c is <'0' or >'9'))return null;
        var unix=now.ToUnixTimeSeconds();
        if(unix<0)return null;
        var center=unix/PeriodSeconds;
        using var key=new EphemeralKey(seed);
        var hotp=new Hotp(key,OtpHashMode.Sha1,6);
        Span<byte> supplied=stackalloc byte[6];
        Span<byte> expected=stackalloc byte[6];
        for(var i=0;i<6;i++)supplied[i]=(byte)code[i];
        long? match=null;
        try
        {
            for(var counter=Math.Max(0,center-1);counter<=center+1;counter++)
            {
                var computed=hotp.ComputeHOTP(counter);
                for(var i=0;i<6;i++)expected[i]=(byte)computed[i];
                if(CryptographicOperations.FixedTimeEquals(supplied,expected))match=counter;
            }
            return match;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(supplied);
            CryptographicOperations.ZeroMemory(expected);
        }
    }
}
