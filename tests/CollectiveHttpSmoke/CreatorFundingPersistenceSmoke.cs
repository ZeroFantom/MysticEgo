using Models.Data;
using MysticEgo.Api.Orchestra.Funding;
internal static class CreatorFundingPersistenceSmoke
{
    private static void Check(bool ok,string message){if(!ok)throw new Exception("Creator persistence: "+message);}
    public static async Task Run()
    {
        var tmp=Directory.CreateTempSubdirectory("creator-funding-").FullName;
        try{
            var cs="Data Source="+Path.Combine(tmp,"node.db");
            var a=Guid.NewGuid();var b=Guid.NewGuid();var goal=new CreatorGoal(Guid.NewGuid(),"VRM",100_000);
            var db=new CreatorFundingPersistence(new DynamicEntityStore(cs));
            Check(await db.AddGoal(a,goal)==ImportResult.Added,"create");
            Check(await db.AddGoal(a,goal)==ImportResult.Duplicate,"retry");
            Check(await db.AddGoal(a,goal with {Target=1})==ImportResult.Conflict,"conflict");
            Check((await db.List(b)).Length==0,"private goal");
            Check(await db.AddGoal(b,goal)==ImportResult.Added,"independent goal");
            var e=new CreatorContribution(a,"manual","op1",goal.Id,50_000);
            Check(await db.Confirm(a,e)==ImportResult.Added,"confirmed");
            Check(await db.Confirm(b,e)==ImportResult.Invalid,"wrong recipient");
            Check(await db.ConfirmReturn(a,new(a,"manual","op2","op1",20_000))==ImportResult.Added,"refund");
            var restart=new CreatorFundingPersistence(new DynamicEntityStore(cs));
            Check((await restart.List(a)).Single().Raised==30_000,"restart");
            Check((await restart.List(b)).Single().Raised==0,"isolated restart");
            Check(await restart.Confirm(a,e)==ImportResult.Duplicate,"durable idempotency");
        }finally{try{Directory.Delete(tmp,true);}catch(IOException){}}
    }
}
