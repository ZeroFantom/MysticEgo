using Models.Data;
using MysticEgo.Api.Orchestra.Controllers;
internal static class DimensionPersistenceSmoke
{
    private sealed class Clock:TimeProvider{
        public DateTimeOffset Now=DateTimeOffset.FromUnixTimeSeconds(2000000000);
        public override DateTimeOffset GetUtcNow()=>Now;
    }
    private static void Check(bool value,string reason){if(!value)throw new Exception("Dimension persistence: "+reason);}
    public static async Task Run(){
        var tmp=Directory.CreateTempSubdirectory("dimension-db-").FullName;
        try{
            var store=new DynamicEntityStore("Data Source="+Path.Combine(tmp,"node.db"));
            var clock=new Clock();
            var a=new ParallelDimensions.Person(Guid.NewGuid(),"Owner");
            var b=new ParallelDimensions.Person(Guid.NewGuid(),"Friend");
            var c=new ParallelDimensions.Person(Guid.NewGuid(),"Pending");
            var rooms=new ParallelDimensions(clock);var db=new DimensionPersistence(rooms,store,true);
            var id=(await db.Create(()=>rooms.Create(a,"Permanent",[b,c],true)))!.Value;
            var temporary=(await db.Create(()=>rooms.Create(a,"Temporary",[b])))!.Value;
            Check(await db.Change(id,()=>rooms.Accept(id,b.Id)),"accept");
            Check(await db.Change(id,()=>rooms.Send(id,b.Id,"Saved message")),"message");
            Check(await db.Change(id,()=>rooms.Move(id,b.Id,2,3,45,"amber")),"pose");
            var obj=new SceneObject(Guid.NewGuid(),"lantern",1.5,-2,45);
            var layout=new DimensionEnvironment("garden",0,[obj]);
            Check(!await db.Change(id,()=>rooms.EditEnvironment(id,b.Id,layout)),"non-owner cannot edit");
            Check(!await db.Change(id,()=>rooms.EditEnvironment(id,a.Id,layout with {Theme="arbitrary"})),"invalid theme");
            Check(!await db.Change(id,()=>rooms.EditEnvironment(id,a.Id,layout with {Objects=[obj,obj]})),"duplicate object");
            Check(!await db.Change(id,()=>rooms.EditEnvironment(id,a.Id,layout with {Objects=[obj with {X=double.NaN}]})),"invalid coordinate");
            Check(!await db.Change(id,()=>rooms.EditEnvironment(id,a.Id,layout with {Objects=[obj with {Kind="external"}]})),"unapproved asset");
            Check(!await db.Change(id,()=>rooms.EditEnvironment(id,a.Id,layout with {Objects=[obj with {Yaw=46}]})),"invalid angle");
            Check(await db.Change(id,()=>rooms.EditEnvironment(id,a.Id,layout)),"owner edit");
            Check(!await db.Change(id,()=>rooms.EditEnvironment(id,a.Id,layout)),"stale revision");
            var live=await db.Read(()=>rooms.Read(id,b.Id));
            Check(live?.Environment is {Theme:"garden",Revision:1}&&live.Environment.Objects.Single()==obj,"shared layout");
            live!.Environment!.Objects[0]=obj with {Kind="plant"};
            Check((await db.Read(()=>rooms.Read(id,b.Id)))!.Environment!.Objects.Single()==obj,"snapshot does not expose mutable state");
            var bench=new SceneObject(Guid.NewGuid(),"bench",0,0,0);
            var lamp=new SceneObject(Guid.NewGuid(),"lantern",0,1,0);
            Check(await db.Change(id,()=>rooms.EditEnvironment(id,a.Id,new DimensionEnvironment("garden",1,[bench,lamp]))),"interaction layout");
            Check(!await db.Change(id,()=>rooms.Interact(id,b.Id,bench.Id,"sit",2)),"distance checked");
            clock.Now=clock.Now.AddSeconds(1);
            Check(await db.Change(id,()=>rooms.Move(id,a.Id,0,0,0,"violet")),"owner approaches");
            Check(await db.Change(id,()=>rooms.Move(id,b.Id,0,0,0,"amber")),"friend approaches");
            Check(!await db.Change(id,()=>rooms.Interact(id,c.Id,bench.Id,"sit",2)),"pending invitation cannot interact");
            Check(await db.Change(id,()=>rooms.Interact(id,a.Id,bench.Id,"sit",2)),"sit");
            Check(!await db.Change(id,()=>rooms.Interact(id,b.Id,bench.Id,"sit",2)),"seat exclusive");
            Check(!await db.Change(id,()=>rooms.Move(id,a.Id,1,0,0,"violet")),"seated cannot move");
            clock.Now=clock.Now.AddSeconds(1);
            Check(await db.Change(id,()=>rooms.Interact(id,a.Id,bench.Id,"stand",2)),"stand");
            Check(await db.Change(id,()=>rooms.Interact(id,b.Id,lamp.Id,"deactivate",2)),"lamp switched off");
            Check(!await db.Change(id,()=>rooms.Interact(id,a.Id,lamp.Id,"activate",2)),"stale revision rejected");
            clock.Now=clock.Now.AddSeconds(1);
            Check(await db.Change(id,()=>rooms.Interact(id,a.Id,bench.Id,"sit",3)),"seat before restart");
            Check(await db.Change(id,()=>rooms.Move(id,b.Id,2,3,45,"amber")),"friend saved position");
            clock.Now=clock.Now.AddDays(2);
            // Fresh registry + storage service simulates a process restart.
            var restarted=new ParallelDimensions(clock);
            var reload=new DimensionPersistence(restarted,new DynamicEntityStore("Data Source="+Path.Combine(tmp,"node.db")),true);
            var view=await reload.Read(()=>restarted.Read(id,b.Id));
            Check(view is {Permanent:true}&&view.Messages.Single().Text=="Saved message"&&view.Members.Single(p=>p.Id==b.Id).X==2,"restore messages and positions");
            Check(view?.Environment is {Theme:"garden",Revision:3}&&view.Environment.Objects.Single(x=>x.Id==lamp.Id).Active==false,"restore environment and lamp");
            Check(view!.Members.All(m=>m.SeatId is null),"seat occupancy does not survive restart");
            Check(await reload.Read(()=>restarted.Read(temporary,a.Id)) is null,"temporary not persisted");
            Check(await reload.Read(()=>restarted.Read(id,c.Id)) is null&&(await reload.Read(()=>restarted.List(c.Id))).Single().Invitation,"pending still not member");
            Check(await reload.Change(id,()=>restarted.Remove(id,a.Id,b.Id)),"owner removal");
            var third=new ParallelDimensions(clock);var reloaded=new DimensionPersistence(third,store,true);
            Check(await reloaded.Read(()=>third.Read(id,b.Id)) is null,"removal survives restart");
            Check(await reloaded.Change(id,()=>third.Leave(id,a.Id)),"owner closes");
            var final=new ParallelDimensions(clock);var last=new DimensionPersistence(final,store,true);
            Check((await last.Read(()=>final.List(a.Id))).Length==0,"closed room never resurrects");
            Check((await store.ListAsync<DimensionRecord>()).Count==0,"stored room deleted");
            var disabled=new DimensionPersistence(final,store,false);
            Check(!disabled.Enabled,"default-off configuration");
        }finally{try{Directory.Delete(tmp,true);}catch(IOException){}}
    }
}
