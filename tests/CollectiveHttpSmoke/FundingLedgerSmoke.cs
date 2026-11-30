using MysticEgo.Api.Orchestra.Funding;
internal static class FundingLedgerSmoke
{
    private static void Check(bool ok,string message){if(!ok)throw new Exception("Funding: "+message);}
    public static void Run()
    {
        var ledger=new FundingLedger();
        var now=DateTimeOffset.FromUnixTimeSeconds(2000000000);
        var payment=new FundingReceipt("bank:1",Guid.NewGuid(),100_000,1_000,600,now,"receipt:1");
        Check(ledger.Import(payment)==ImportResult.Added,"confirmed receipt");
        Check(ledger.Import(payment)==ImportResult.Duplicate,"repeated import");
        Check(ledger.Import(payment with {Amount=99_999})==ImportResult.Conflict,"changed bank operation");
        Check(ledger.Totals()==new FundingTotals(100_000,0,1_000,6_000,0,93_000),"initial reserve");
        var a=new FundingAllocation(Guid.NewGuid(),"Infrastructure",80_000);
        Check(ledger.Allocate(a)==ImportResult.Added&&ledger.Allocate(a)==ImportResult.Duplicate,"allocation idempotency");
        Check(ledger.Allocate(new(Guid.NewGuid(),"Development",13_001))==ImportResult.InsufficientFunds,"budget ceiling");
        var refund=new FundingRefund("bank:2","bank:1",20_000,now.AddMinutes(1));
        Check(ledger.Import(refund)==ImportResult.Added&&ledger.Import(refund)==ImportResult.Duplicate,"partial refund");
        Check(ledger.Totals()==new FundingTotals(100_000,20_000,1_000,4_800,80_000,-5_800),"refund creates visible deficit");
        Check(ledger.Import(refund with {OperationId="bank:3",Amount=80_001})==ImportResult.Invalid,"no excess refund");
        Check(ledger.Import(refund with {OperationId="bank:1"})==ImportResult.Conflict,"cross-kind operation collision");
        Check(ledger.Import(refund with {OperationId="bank:4",ReceiptOperationId="unknown"})==ImportResult.Invalid,"unmatched refund");
        Check(ledger.Allocate(new(Guid.NewGuid(),"Development",1))==ImportResult.InsufficientFunds,"no allocations during deficit");
        var tiny=new FundingLedger();
        Check(tiny.Import(payment with {Amount=1,Fee=0,ReserveBasisPoints=400})==ImportResult.Added&&tiny.Totals().Reserve==1,"integer upward rounding");
    }
}
