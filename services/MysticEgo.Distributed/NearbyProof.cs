using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace MysticEgo.Distributed;

// Shared by trusted network gateway and Orchestra. Never distribute the secret to an app.
public static class NearbyProof
{
    public sealed record Ticket(Guid RoomId,Guid AccountId,long IssuedAt,string Signature);
    private static byte[] Payload(Guid room,Guid account,long stamp)=>Encoding.UTF8.GetBytes(
        "mysticego.nearby.v1\n"+room.ToString("D")+"\n"+account.ToString("D")+"\n"+stamp.ToString(CultureInfo.InvariantCulture));
    public static bool ValidKey(string? key)=>key is {Length:64}&&key.All(Uri.IsHexDigit);
    public static Ticket Issue(Guid room,Guid account,DateTimeOffset now,string key){
        var stamp=now.ToUnixTimeSeconds();
        return new(room,account,stamp,Convert.ToHexString(HMACSHA256.HashData(Convert.FromHexString(key),Payload(room,account,stamp))).ToLowerInvariant());
    }
    public static bool Verify(Ticket ticket,Guid actor,DateTimeOffset now,string? key){
        if(actor==Guid.Empty||ticket.AccountId!=actor||ticket.RoomId==Guid.Empty||!ValidKey(key)||!ValidKey(ticket.Signature))return false;
        var stamp=now.ToUnixTimeSeconds();
        if(ticket.IssuedAt<stamp-20||ticket.IssuedAt>stamp+3)return false;
        var mac=HMACSHA256.HashData(Convert.FromHexString(key!),Payload(ticket.RoomId,ticket.AccountId,ticket.IssuedAt));
        return CryptographicOperations.FixedTimeEquals(mac,Convert.FromHexString(ticket.Signature));
    }
}
