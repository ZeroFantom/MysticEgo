using Models.Data;
using MysticEgo.Api.Orchestra.Funding;
internal static class FundingPersistenceSmoke
{
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Funding persistence: "+reason);}
    public static async Task Run()
    {
        var tmp=Directory.CreateTempSubdirectory("funding-db-").FullName;
        try
        {
            var connection="Data Source="+Path.Combine(tmp,"node.db");
            var db=new FundingPersistence(new DynamicEntityStore(connection));
            var now=DateTimeOffset.FromUnixTimeSeconds(2000000000);
            var receipt=new FundingReceipt("bank:1",Guid.NewGuid(),100_000,1000,600,now);
            var allocation=new FundingAllocation(Guid.NewGuid(),"Infrastructure",80_000);
            var refund=new FundingRefund("bank:2","bank:1",20_000,now.AddMinutes(1));
            Check(await db.Import(receipt)==ImportResult.Added,"receipt");
            Check(await db.Allocate(allocation)==ImportResult.Added,"allocation");
            Check(await db.Import(refund)==ImportResult.Added,"refund");
            var restored=new FundingPersistence(new DynamicEntityStore(connection));
            Check(await restored.Totals()==new FundingTotals(100_000,20_000,1000,4800,80_000,-5800),"deficit restored in original event order");
            Check(await restored.Import(receipt)==ImportResult.Duplicate,"receipt replay");
            Check(await restored.Import(refund)==ImportResult.Duplicate,"refund replay");
            Check(await restored.Allocate(allocation)==ImportResult.Duplicate,"allocation replay");
            Check(await restored.Allocate(new(Guid.NewGuid(),"Development",1))==ImportResult.InsufficientFunds,"deficit blocks new allocations");
            Check((await restored.History()).Length==3,"duplicates do not append");
            var report=await restored.Read();
            Check(report.History.Length==3&&report.Totals.Available==-5800,"consistent report");
        }
        finally{try{Directory.Delete(tmp,true);}catch(IOException){}}
    }
}
