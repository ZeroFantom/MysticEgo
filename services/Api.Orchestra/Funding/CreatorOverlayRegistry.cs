using System.Security.Cryptography;
using System.Text;

namespace MysticEgo.Api.Orchestra.Funding;

// Ephemeral one-overlay-per-owner capability. No payment or account permissions.
public sealed class CreatorOverlayRegistry(TimeProvider clock)
{
    public sealed record Grant(string Token,DateTimeOffset ExpiresAt);
    public sealed record Access(Guid Owner,Guid Goal,DateTimeOffset ExpiresAt);
    private sealed class Entry(Access access){public Access Access=access;public DateTimeOffset LastRead=DateTimeOffset.MinValue;}
    private readonly object gate=new();
    private readonly Dictionary<string,Entry> entries=new(StringComparer.Ordinal);
    private static string Hash(string token)=>Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(token)));
    private void Sweep(DateTimeOffset now){foreach(var k in entries.Where(p=>p.Value.Access.ExpiresAt<=now).Select(p=>p.Key).ToArray())entries.Remove(k);}
    public Grant? Issue(Guid owner,Guid goal)
    {
        if(owner==Guid.Empty||goal==Guid.Empty)return null;
        lock(gate){
            var now=clock.GetUtcNow();Sweep(now);
            foreach(var k in entries.Where(p=>p.Value.Access.Owner==owner).Select(p=>p.Key).ToArray())entries.Remove(k);
            if(entries.Count>=200)return null;
            var token=Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
            var expires=now.AddHours(12);
            entries.Add(Hash(token),new(new(owner,goal,expires)));
            return new(token,expires);
        }
    }
    public void Revoke(Guid owner){lock(gate){foreach(var k in entries.Where(p=>p.Value.Access.Owner==owner).Select(p=>p.Key).ToArray())entries.Remove(k);}}
    private static bool Valid(string? token)=>token is {Length:64}&&token.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    public Access? Read(string? token,out bool throttled)
    {
        throttled=false;if(!Valid(token))return null;
        lock(gate){
            var now=clock.GetUtcNow();Sweep(now);
            if(!entries.TryGetValue(Hash(token!),out var entry))return null;
            if(now-entry.LastRead<TimeSpan.FromSeconds(3)){throttled=true;return null;}
            entry.LastRead=now;return entry.Access;
        }
    }
    public bool Current(string? token,Access access)
    {
        if(!Valid(token))return false;
        lock(gate){Sweep(clock.GetUtcNow());return entries.TryGetValue(Hash(token!),out var entry)&&entry.Access==access;}
    }
}
