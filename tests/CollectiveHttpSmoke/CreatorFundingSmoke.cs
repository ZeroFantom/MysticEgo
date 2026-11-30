using MysticEgo.Api.Orchestra.Funding;
internal static class CreatorFundingSmoke
{
    private static void Check(bool ok,string name){if(!ok)throw new Exception("Creator funding: "+name);}
    public static void Run(){
        var owner=Guid.NewGuid();var other=Guid.NewGuid();var book=new CreatorFundingBook(owner);var goal=Guid.NewGuid();
        Check(book.AddGoal(new(goal,"VRM",100_000)),"goal");
        var e=new CreatorContribution(owner,"cloudtips","id1",goal,50_000);
        Check(book.Confirm(e)==ImportResult.Added,"contribution");
        Check(book.Confirm(e)==ImportResult.Duplicate,"duplicate");
        Check(book.Confirm(e with {Amount=60_000})==ImportResult.Conflict,"conflict");
        Check(book.Confirm(e with {CreatorId=other,OperationId="other"})==ImportResult.Invalid,"recipient isolation");
        Check(book.Confirm(e with {Provider="yookassa"})==ImportResult.Added,"provider-scoped IDs");
        var refund=new CreatorReturn(owner,"cloudtips","id2","id1",20_000);
        Check(book.ConfirmReturn(refund)==ImportResult.Added,"refund");
        Check(book.ConfirmReturn(refund)==ImportResult.Duplicate,"refund replay");
        Check(book.ConfirmReturn(refund with {OperationId="id3",Amount=30_001})==ImportResult.Invalid,"over-refund");
        Check(book.ConfirmReturn(refund with {CreatorId=other,OperationId="id4"})==ImportResult.Invalid,"refund isolation");
        Check(book.Progress(goal)==new CreatorGoalProgress(goal,"VRM",100_000,100_000,20_000,80_000),"progress");
        Check(book.Progress(Guid.NewGuid()) is null,"unknown goal");
    }
}
