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
        Check(rooms.Leave(id,b.Id)&&rooms.Read(id,b.Id) is null&&!rooms.Send(id,b.Id,"after leave"),"leave revokes room");
        Check(rooms.Leave(id,a.Id)&&rooms.Read(id,a.Id) is null,"owner closes");
        id=rooms.Create(a,"Expiry",[b])!.Value;c.Now=c.Now.AddHours(13);rooms.Sweep();
        Check(rooms.List(a.Id).Length==0&&rooms.Read(id,a.Id) is null,"room and scene expiry");
    }
}
