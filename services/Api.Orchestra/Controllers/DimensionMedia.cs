using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MysticEgo.Api.Orchestra.Controllers;

// Server-side LiveKit admission only; do not send the signing secret to clients.
// Separate credential domain from Auth, TURN and studio keys.
public static class DimensionMedia
{
    public sealed record Admission(string ServerUrl,string ParticipantToken,DateTimeOffset ExpiresAt);
    internal static string Encode(byte[] value)=>Convert.ToBase64String(value).TrimEnd('=').Replace('+','-').Replace('/','_');
    public static string RoomName(Guid room,Guid epoch)=>"mysticego-dimension-"+room.ToString("N")+"-"+epoch.ToString("N");
    public static bool ManagedRoom(string? room)=>room is not null&&Regex.IsMatch(room,@"\Amysticego-dimension-[0-9a-f]{32}(-[0-9a-f]{32})?\z");
    public static Admission? Issue(IConfiguration config,ParallelDimensions.View room,Guid actor,DateTimeOffset now,bool camera,bool screen)
    {
        if(!config.GetValue<bool>("ParallelDimensions:Media:Enabled")||room.Id==Guid.Empty||room.MediaEpoch==Guid.Empty||actor==Guid.Empty||room.Expires<=now||
            !room.Members.Any(p=>p.Id==actor))return null;
        var url=config["ParallelDimensions:Media:Url"];
        var key=config["ParallelDimensions:Media:ApiKey"];
        var secret=config["ParallelDimensions:Media:ApiSecret"];
        if(!Uri.TryCreate(url,UriKind.Absolute,out var uri)||uri.Scheme!="wss"||string.IsNullOrEmpty(uri.Host)||
           uri.UserInfo.Length!=0||uri.AbsolutePath!="/"||uri.Query.Length!=0||uri.Fragment.Length!=0||
           key is not {Length:>=6 and <=128}||!Regex.IsMatch(key,@"\A[A-Za-z0-9_-]+\z")||
           secret is not {Length:>=32 and <=256}||secret.Any(char.IsControl))return null;
        var expires=now.AddSeconds(60);if(room.Expires<expires)expires=room.Expires;
        // Do not expose Auth UUID to media peers. Stable only within this room.
        var identity=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("dimension-media:v1:"+room.Id.ToString("N")+":"+actor.ToString("N")))).ToLowerInvariant();
        var sources=new List<string>{"microphone"};if(camera)sources.Add("camera");if(screen)sources.Add("screen_share");
        var header=Encode(JsonSerializer.SerializeToUtf8Bytes(new{alg="HS256",typ="JWT"}));
        var body=Encode(JsonSerializer.SerializeToUtf8Bytes(new{
            iss=key,sub=identity,nbf=now.ToUnixTimeSeconds(),exp=expires.ToUnixTimeSeconds(),
            jti=Guid.NewGuid().ToString("N"),
            video=new{roomJoin=true,room=RoomName(room.Id,room.MediaEpoch),canPublish=true,
                canPublishSources=sources,canSubscribe=true,canPublishData=false,canUpdateOwnMetadata=false}
        }));
        var data=header+"."+body;
        var signature=Encode(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret),Encoding.ASCII.GetBytes(data)));
        return new(uri.GetLeftPart(UriPartial.Authority),data+"."+signature,expires);
    }
}
