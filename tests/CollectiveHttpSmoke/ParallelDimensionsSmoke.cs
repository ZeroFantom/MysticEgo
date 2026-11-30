using Microsoft.Extensions.Configuration;
using MysticEgo.Api.Orchestra.Controllers;
internal static class ParallelDimensionsSmoke
{
    private sealed class Clock:TimeProvider{public DateTimeOffset Now=DateTimeOffset.FromUnixTimeSeconds(2000000000);public override DateTimeOffset GetUtcNow()=>Now;}
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Dimensions: "+reason);}
    public static void Run(){
        var c=new Clock();var rooms=new ParallelDimensions(c);
        var a=new ParallelDimensions.Person(Guid.NewGuid(),"Owner");var b=new ParallelDimensions.Person(Guid.NewGuid(),"Friend");var stranger=Guid.NewGuid();
        var id=rooms.Create(a,"Test",[b])!.Value;
        Check(rooms.List(b.Id).Single().Invitation&&rooms.Read(id,b.Id) is null&&!rooms.Send(id,b.Id,"before acceptance"),"invitation not membership");
        Check(!rooms.Accept(id,stranger)&&rooms.Read(id,stranger) is null,"stranger isolation");
        Check(rooms.Accept(id,b.Id)&&rooms.Read(id,a.Id)!.Members.Length==2,"accepted invitation");
        Check(!rooms.Move(id,stranger,0,0,0,"scout")&&!rooms.Move(id,a.Id,double.NaN,0,0,"scout")&&!rooms.Move(id,a.Id,6,0,0,"scout"),"pose authorization and bounds");
        Check(rooms.Move(id,a.Id,1,2,45,"amber")&&rooms.Read(id,b.Id)!.Members.Single(x=>x.Id==a.Id).X==1,"shared scene");
        Check(!rooms.Move(id,a.Id,2,2,45,"amber"),"movement throttle");
        Check(rooms.Send(id,b.Id,"hello")&&rooms.Read(id,a.Id)!.Messages.Length==1,"room text");
        var extra=new ParallelDimensions.Person(Guid.NewGuid(),"Extra");
        Check(!rooms.Invite(id,b.Id,extra)&&rooms.Invite(id,a.Id,extra)&&!rooms.Invite(id,a.Id,extra),"owner-only invitations");
        Check(rooms.Read(id,extra.Id) is null&&rooms.Accept(id,extra.Id),"invitation acceptance");
        var previousEpoch=rooms.Read(id,a.Id)!.MediaEpoch;
        Check(!rooms.Remove(id,b.Id,extra.Id)&&rooms.Remove(id,a.Id,extra.Id)&&rooms.Read(id,extra.Id) is null,"owner removal");
        Check(rooms.Read(id,a.Id)!.MediaEpoch!=previousEpoch&&!rooms.ActiveMediaRooms().Contains(DimensionMedia.RoomName(id,previousEpoch)),"removal rotates media epoch");
        var config=new Microsoft.Extensions.Configuration.ConfigurationBuilder().AddInMemoryCollection().Build();
        var view=rooms.Read(id,a.Id)!;
        Check(DimensionMedia.Issue(config,view,a.Id,c.Now,true,true) is null,"disabled media default");
        config["ParallelDimensions:Media:Enabled"]="true";
        config["ParallelDimensions:Media:Url"]="wss://media.example.invalid";
        config["ParallelDimensions:Media:ApiKey"]="fixture_key";
        config["ParallelDimensions:Media:ApiSecret"]=new string('s',48);
        var admission=DimensionMedia.Issue(config,view,a.Id,c.Now,false,false)!;
        Check(admission.ExpiresAt==c.Now.AddSeconds(60)&&admission.ServerUrl=="wss://media.example.invalid","short-lived secure endpoint");
        var parts=admission.ParticipantToken.Split('.');
        byte[] Decode(string part)=>Convert.FromBase64String(part.Replace('-','+').Replace('_','/')+new string('=',(4-part.Length%4)%4));
        using var payload=System.Text.Json.JsonDocument.Parse(Decode(parts[1]));
        var root=payload.RootElement;var grant=root.GetProperty("video");
        Check(root.GetProperty("iss").GetString()=="fixture_key"&&root.GetProperty("sub").GetString()!=a.Id.ToString()&&grant.GetProperty("room").GetString()==DimensionMedia.RoomName(id,view.MediaEpoch),"room scoped opaque identity");
        Check(grant.GetProperty("canPublishSources").GetArrayLength()==1&&grant.GetProperty("canPublishSources")[0].GetString()=="microphone"&&!grant.GetProperty("canPublishData").GetBoolean()&&!grant.TryGetProperty("roomAdmin",out _),"least privilege grant");
        var signature=System.Security.Cryptography.HMACSHA256.HashData(System.Text.Encoding.UTF8.GetBytes(new string('s',48)),System.Text.Encoding.ASCII.GetBytes(parts[0]+"."+parts[1]));
        Check(signature.SequenceEqual(Decode(parts[2])),"JWT signature");
        Check(DimensionMedia.Issue(config,view,extra.Id,c.Now,true,true) is null&&DimensionMedia.Issue(config,view,stranger,c.Now,true,true) is null,"removed and stranger cannot mint tokens");
        config["ParallelDimensions:Media:Url"]="ws://media.example.invalid";
        Check(DimensionMedia.Issue(config,view,a.Id,c.Now,true,true) is null,"no insecure production endpoint");

        var beforeLeave=rooms.Read(id,a.Id)!.MediaEpoch;
        Check(rooms.Leave(id,b.Id)&&rooms.Read(id,b.Id) is null&&!rooms.Send(id,b.Id,"after leave"),"leave revokes room");
        Check(rooms.Read(id,a.Id)!.MediaEpoch!=beforeLeave,"departure rotates media epoch");
        Check(rooms.Leave(id,a.Id)&&rooms.Read(id,a.Id) is null&&rooms.ActiveMediaRooms().Length==0,"owner closes");
        id=rooms.Create(a,"Expiry",[b])!.Value;c.Now=c.Now.AddHours(13);rooms.Sweep();
        Check(rooms.List(a.Id).Length==0&&rooms.Read(id,a.Id) is null,"room and scene expiry");
    }
}
