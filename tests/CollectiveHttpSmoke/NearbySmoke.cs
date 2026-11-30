using Microsoft.Extensions.Configuration;
using MysticEgo.Api.Orchestra.Controllers;
using MysticEgo.Distributed;
using System.Text.Json;

internal static class NearbySmoke
{
    private sealed class Clock:TimeProvider{
        public DateTimeOffset Now=DateTimeOffset.FromUnixTimeSeconds(2000000000);
        public override DateTimeOffset GetUtcNow()=>Now;
    }
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Nearby: "+reason);}
    public static void Run(){
        var clock=new Clock();var a=Guid.NewGuid();var b=Guid.NewGuid();var c=Guid.NewGuid();
        var pub=Guid.NewGuid();var priv=Guid.NewGuid();var corp=Guid.NewGuid();
        var key=new string('a',64);var privateKey=new string('b',64);
        var values=new Dictionary<string,string?>{{"Nearby:Enabled","true"}};
        void Room(Guid id,string kind,string secret,string allow){
            var prefix="Nearby:Rooms:"+id.ToString("D")+":";
            values[prefix+"Kind"]=kind;values[prefix+"Key"]=secret;values[prefix+"Label"]="Same WiFi label";values[prefix+"AllowedAccounts"]=allow;
        }
        Room(pub,"public",key,"");Room(priv,"private",privateKey,b.ToString());Room(corp,"corporate",privateKey,c.ToString());
        var config=new ConfigurationBuilder().AddInMemoryCollection(values).Build();
        var rooms=new NearbyRooms(config,clock);
        NearbyProof.Ticket Ticket(Guid room,Guid actor,string secret)=>NearbyProof.Issue(room,actor,clock.Now,secret);
        var proof=Ticket(pub,a,key);
        Check(!rooms.Renew(a,proof),"opt-in required");
        Check(rooms.SetEnabled(a,true)&&rooms.SetEnabled(b,true)&&rooms.SetEnabled(c,true),"opt-in");
        Check(!rooms.Renew(b,proof)&&!rooms.Renew(a,proof with {RoomId=priv})&&!rooms.Renew(a,proof with {Signature=new string('0',64)}),"proof binding and tampering");
        Check(!rooms.Renew(a,Ticket(priv,a,privateKey))&&!rooms.Renew(a,Ticket(corp,a,privateKey)),"restricted policy");
        Check(rooms.Renew(a,proof)&&rooms.Renew(b,Ticket(pub,b,key))&&rooms.Renew(c,Ticket(corp,c,privateKey)),"join");
        var alias=rooms.Read(a).Room!.Alias;
        Check(rooms.Read(a).Room!.Participants==2&&rooms.Read(c).Room!.Participants==1,"distinct rooms with identical label");
        Check(rooms.Send(a,alias,"hello")&&!rooms.Send(a,alias,"spam"),"message throttle");
        var view=rooms.Read(b).Room!;
        Check(view.Messages.Length==1&&view.Messages[0].Nickname is null&&view.Messages[0].Alias==alias,"anonymous projection");
        Check(!JsonSerializer.Serialize(view).Contains(a.ToString(),StringComparison.OrdinalIgnoreCase)&&rooms.Read(c).Room!.Messages.Length==0,"account hidden and room isolation");
        Check(rooms.Reveal(a,alias,"Player fixture")&&rooms.Read(b).Room!.Messages[0].Nickname=="Player fixture","explicit reveal");
        Check(rooms.Reveal(a,alias,null)&&rooms.Read(b).Room!.Messages[0].Nickname is null,"hide reveal");
        clock.Now=clock.Now.AddSeconds(21);
        Check(!rooms.Renew(a,proof),"old proof rejected");
        Check(rooms.Renew(b,Ticket(priv,b,privateKey))&&rooms.Read(b).Room!.Messages.Length==0,"move to private room");
        Check(!rooms.Reveal(b,alias,"Wrong visit")&&!rooms.Send(b,alias,"Wrong visit"),"visit-scoped actions");
        clock.Now=clock.Now.AddSeconds(91);rooms.Sweep();
        Check(rooms.Read(a).Room is null&&rooms.Read(b).Room is null&&rooms.Read(c).Room is null,"disconnect expiry");
        Check(rooms.Renew(a,Ticket(pub,a,key))&&rooms.Read(a).Room!.Alias!=alias&&rooms.Read(a).Room!.Messages.Length==0,"fresh alias and empty room");
        Check(rooms.SetEnabled(a,false)&&rooms.Read(a).Room is null&&!rooms.Renew(a,Ticket(pub,a,key)),"opt-out");
        config["Nearby:OpenWifiEnabled"]="true";
        config["Nearby:OpenWifiKey"]=new string('c',64);
        var wifi=new string('d',64);
        Check(rooms.SetEnabled(a,true)&&rooms.RenewOpenWifi(a,wifi)&&rooms.RenewOpenWifi(b,wifi),"open Wi-Fi without Local");
        var open=rooms.Read(a).Room!;
        Check(open.Kind=="public"&&open.Participants==2,"open Wi-Fi peers");
        Check(!rooms.Move(a,"wrong alias",0,0,0,"scout")&&!rooms.Move(a,open.Alias,6,0,0,"scout"),"anonymous scene validation");
        Check(rooms.Move(a,open.Alias,2,3,45,"amber")&&rooms.Read(b).Room!.Scene.Single(x=>x.Id==open.Alias).X==2,"anonymous shared scene");
        Check(rooms.Renew(c,Ticket(corp,c,privateKey))&&!rooms.RenewOpenWifi(c,wifi),"open observation cannot replace managed membership");
        Check(!JsonSerializer.Serialize(rooms.Read(b)).Contains(a.ToString(),StringComparison.OrdinalIgnoreCase),"scene keeps account ID private");
        clock.Now=clock.Now.AddSeconds(91);rooms.Sweep();Check(rooms.Read(a).Room is null,"open Wi-Fi expiry");
        config["Nearby:Enabled"]="false";
        Check(!rooms.SetEnabled(b,true)&&!rooms.Read(b).Available,"default-off gate");
    }
}
