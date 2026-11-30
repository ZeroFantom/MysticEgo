namespace MysticEgo.Api.Orchestra.Funding;

// Pure accounting kernel. No bank credentials, payment execution or public endpoints.
public sealed record FundingReceipt(string OperationId,Guid OrderId,long Amount,long Fee,int ReserveBasisPoints,DateTimeOffset ConfirmedAt,string? ReceiptReference=null);
public sealed record FundingRefund(string OperationId,string ReceiptOperationId,long Amount,DateTimeOffset ConfirmedAt);
public sealed record FundingAllocation(Guid Id,string Category,long Amount);
public sealed record FundingTotals(long Gross,long Refunds,long Fees,long Reserve,long Allocated,long Available);
public enum ImportResult { Added, Duplicate, Conflict, Invalid, InsufficientFunds }

public sealed record FundingEvent(FundingReceipt? Receipt=null,FundingRefund? Refund=null,FundingAllocation? Allocation=null);

public sealed class FundingLedger
{
    private readonly object gate=new();
    private readonly List<FundingEvent> events=new();
    private readonly Dictionary<string,FundingReceipt> receipts=new(StringComparer.Ordinal);
    private readonly Dictionary<string,FundingRefund> refunds=new(StringComparer.Ordinal);
    private readonly Dictionary<Guid,FundingAllocation> allocations=new();
    // Bound individual amounts and total record count to keep all sums within Int64.
    private const long MaxAmount=1_000_000_000_000;
    private const int MaxRecords=100_000;
    private static bool Text(string? s,int max)=>s is {Length:>0}&&s.Length<=max&&s.Trim()==s&&!s.Any(char.IsControl);
    private bool Full=>receipts.Count+refunds.Count+allocations.Count>=MaxRecords;

    private FundingTotals Calculate()
    {
        long gross=0,fee=0,returned=0,reserve=0;
        var byReceipt=refunds.Values.GroupBy(x=>x.ReceiptOperationId,StringComparer.Ordinal)
            .ToDictionary(g=>g.Key,g=>g.Sum(x=>x.Amount),StringComparer.Ordinal);
        foreach(var row in receipts.Values)
        {
            var refund=byReceipt.GetValueOrDefault(row.OperationId);
            gross+=row.Amount;fee+=row.Fee;returned+=refund;
            // Reserve uses gross less confirmed refunds, not gross less bank fees.
            // Round upward per receipt; reserve is planning, not a filed tax calculation.
            reserve+=((row.Amount-refund)*row.ReserveBasisPoints+9999)/10000;
        }
        var allocated=allocations.Values.Sum(x=>x.Amount);
        return new(gross,returned,fee,reserve,allocated,gross-returned-fee-reserve-allocated);
    }
    public FundingTotals Totals(){lock(gate)return Calculate();}
    public ImportResult Import(FundingReceipt row)
    {
        if(row is null||!Text(row.OperationId,160)||row.OrderId==Guid.Empty||
           row.Amount is <=0 or >MaxAmount||row.Fee<0||row.Fee>row.Amount||
           row.ReserveBasisPoints is <0 or >10000||row.ConfirmedAt==default||
           row.ReceiptReference is not null&&!Text(row.ReceiptReference,160))return ImportResult.Invalid;
        lock(gate)
        {
            if(receipts.TryGetValue(row.OperationId,out var existing))return existing==row?ImportResult.Duplicate:ImportResult.Conflict;
            if(refunds.ContainsKey(row.OperationId))return ImportResult.Conflict;
            if(Full)return ImportResult.Invalid;
            receipts.Add(row.OperationId,row);events.Add(new(Receipt:row));
            return ImportResult.Added;
        }
    }
    public ImportResult Import(FundingRefund row)
    {
        if(row is null||!Text(row.OperationId,160)||!Text(row.ReceiptOperationId,160)||
           row.Amount is <=0 or >MaxAmount||row.ConfirmedAt==default)return ImportResult.Invalid;
        lock(gate)
        {
            if(refunds.TryGetValue(row.OperationId,out var existing))return existing==row?ImportResult.Duplicate:ImportResult.Conflict;
            if(receipts.ContainsKey(row.OperationId))return ImportResult.Conflict;
            if(Full||!receipts.TryGetValue(row.ReceiptOperationId,out var receipt)||row.ConfirmedAt<receipt.ConfirmedAt)return ImportResult.Invalid;
            var previous=refunds.Values.Where(x=>x.ReceiptOperationId==row.ReceiptOperationId).Sum(x=>x.Amount);
            if(row.Amount>receipt.Amount-previous)return ImportResult.Invalid;
            // Confirmed bank events must be recorded even if they create a budget deficit.
            refunds.Add(row.OperationId,row);events.Add(new(Refund:row));
            return ImportResult.Added;
        }
    }
    public ImportResult Allocate(FundingAllocation row)
    {
        if(row is null||row.Id==Guid.Empty||!Text(row.Category,80)||row.Amount is <=0 or >MaxAmount)return ImportResult.Invalid;
        lock(gate)
        {
            if(allocations.TryGetValue(row.Id,out var existing))return existing==row?ImportResult.Duplicate:ImportResult.Conflict;
            if(Full)return ImportResult.Invalid;
            if(row.Amount>Calculate().Available)return ImportResult.InsufficientFunds;
            allocations.Add(row.Id,row);events.Add(new(Allocation:row));
            return ImportResult.Added;
        }
    }
    public FundingEvent[] Snapshot(){lock(gate)return events.ToArray();}
    public static FundingLedger Restore(IEnumerable<FundingEvent> source)
    {
        var ledger=new FundingLedger();
        foreach(var e in source)
        {
            if(e is null|| (e.Receipt is null?0:1)+(e.Refund is null?0:1)+(e.Allocation is null?0:1)!=1)
                throw new InvalidOperationException("Invalid funding event");
            var result=e.Receipt is not null?ledger.Import(e.Receipt):e.Refund is not null?ledger.Import(e.Refund):ledger.Allocate(e.Allocation!);
            if(result!=ImportResult.Added)throw new InvalidOperationException("Invalid funding history");
        }
        return ledger;
    }
    public FundingAllocation[] Allocations(){lock(gate)return allocations.Values.ToArray();}
}
