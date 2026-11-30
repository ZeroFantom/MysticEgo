using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace MysticEgo.Api.Orchestra.Controllers;

/// <summary>coturn REST credentials, valid only until the call's configured deadline plus a small margin.
/// Shared secret is server-only; issued credentials are not revocable individually by this service.</summary>
public static class AuditTurn
{
    public sealed record IceServer(string[] Urls,string Username,string Credential);
    public sealed record Settings(string IceTransportPolicy,IceServer[] IceServers,DateTimeOffset? ExpiresAt);
    private static readonly Regex UrlPattern=new(@"\Aturns?:[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}:[0-9]{1,5}(\?transport=(udp|tcp))?\z",RegexOptions.CultureInvariant|RegexOptions.NonBacktracking);
    public static bool ValidUrl(string url)
    {
        if(string.IsNullOrEmpty(url)||url.Length>300||!UrlPattern.IsMatch(url))return false;
        var port=url[(url.LastIndexOf(':')+1)..].Split('?')[0];
        return int.TryParse(port,NumberStyles.None,CultureInfo.InvariantCulture,out var p)&&p is >0 and <=65535&&
            !(url.StartsWith("turns:",StringComparison.Ordinal)&&url.EndsWith("transport=udp",StringComparison.Ordinal));
    }
    public static Settings? Create(IConfiguration config,AuditCallRegistry.View call,Guid actor,DateTimeOffset now)
    {
        if(actor==Guid.Empty||call.Id==Guid.Empty||call.Phase!="accepted"||call.Expires<=now||call.Expires>now.AddHours(2))return null;
        var mode=config["AuditCalls:Turn:Mode"]??"direct";
        if(mode=="direct")return new("all",[],null);
        if(mode!="relay")return null;
        var secret=config["AuditCalls:Turn:Secret"];
        var raw=config["AuditCalls:Turn:Urls"]??"";
        if(string.IsNullOrWhiteSpace(secret)||secret.Length<32||secret.Length>256||secret.Any(char.IsControl)||raw.Length>1200)return null;
        var urls=raw.Split(',',StringSplitOptions.TrimEntries|StringSplitOptions.RemoveEmptyEntries).Distinct(StringComparer.Ordinal).ToArray();
        if(urls.Length is <1 or >4||urls.Any(x=>!ValidUrl(x)))return null;
        var expires=call.Expires.AddMinutes(5);
        // Opaque per-call participant tag; never disclose account IDs to TURN.
        var tag=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(call.Id.ToString("N")+":"+actor.ToString("N"))))[..32].ToLowerInvariant();
        var user=expires.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture)+":"+tag;
        var credential=Convert.ToBase64String(HMACSHA1.HashData(Encoding.UTF8.GetBytes(secret),Encoding.UTF8.GetBytes(user)));
        return new("relay",[new(urls,user,credential)],expires);
    }
}
