using Models.Data;
using MysticEgo.Api.Orchestra.Funding;
internal static class MerchantAssignmentSmoke
{
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Merchant assignment: "+reason);}
    public static async Task Run()
    {
        var tmp=Directory.CreateTempSubdirectory("merchant-").FullName;
        try{
            var cs="Data Source="+Path.Combine(tmp,"node.db");
            var a=Guid.NewGuid();var b=Guid.NewGuid();
            var row=new MerchantAssignment(a,"12345",true,false);
            var db=new MerchantAssignmentStore(new DynamicEntityStore(cs));
            Check(await db.Assign(row)==ImportResult.Added,"assign");
            Check(await db.Assign(row)==ImportResult.Duplicate,"retry");
            Check(await db.Assign(row with{Owner=b})==ImportResult.Conflict,"unique shop");
            Check(await db.Assign(row with{ShopId="12346"})==ImportResult.Conflict,"one active per mode");
            Check(await db.Assign(row with{Test=false})==ImportResult.Added,"separate modes");
            Check((await db.List(b)).Length==0,"owner isolation");
            Check(await db.Revoke(b,row.ShopId,true)==ImportResult.Invalid,"foreign revoke");
            Check(await db.Revoke(a,row.ShopId,true)==ImportResult.Added,"revoke");
            var restart=new MerchantAssignmentStore(new DynamicEntityStore(cs));
            Check((await restart.List(a)).Single(x=>x.Test).Revoked,"durable revoke");
            Check(await restart.Assign(row)==ImportResult.Conflict,"no silent reactivation");
            Check(await restart.Assign(row with{Owner=b})==ImportResult.Conflict,"no reassignment");
            Check(await restart.Assign(row with{ShopId="12346"})==ImportResult.Added,"replacement shop");
        }finally{try{Directory.Delete(tmp,true);}catch(IOException){}}
    }
}
