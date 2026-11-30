using Models.Data;

namespace MysticEgo.Api.Orchestra.Funding;

[Entity("mysticego.funding.ledger",1)]
public sealed class FundingRecord
{
    [EntityKey] public Guid Id {get;set;}
    public FundingEvent[] Events {get;set;}=[];
}

// Single writer only. No cached authoritative balance: reload before every operation.
// An ambiguous write is reconciled by retrying the same operation identifier.
public sealed class FundingPersistence(DynamicEntityStore store)
{
    private static readonly Guid LedgerId=new("0b04ec8d-3e42-44f8-9b41-268a39bcbe01");
    private readonly SemaphoreSlim gate=new(1,1);
    private const int PilotLimit=2000;
    private async Task<FundingLedger> Load(CancellationToken ct)
    {
        var rows=await store.ListAsync<FundingRecord>(2,ct);
        if(rows.Count==0)return new FundingLedger();
        if(rows.Count!=1)throw new InvalidOperationException("Unexpected funding records");
        var row=rows.Single();
        if(row.Id!=LedgerId||row.Events is null||row.Events.Length>PilotLimit)throw new InvalidOperationException("Invalid stored funding record");
        return FundingLedger.Restore(row.Events);
    }
    public sealed record Report(FundingTotals Totals,FundingEvent[] History);
    public async Task<Report> Read(CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try{var ledger=await Load(ct);return new(ledger.Totals(),ledger.Snapshot());}
        finally{gate.Release();}
    }
    public async Task<FundingTotals> Totals(CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try{return (await Load(ct)).Totals();}
        finally{gate.Release();}
    }
    public async Task<FundingEvent[]> History(CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try{return (await Load(ct)).Snapshot();}
        finally{gate.Release();}
    }
    private async Task<ImportResult> Change(Func<FundingLedger,ImportResult> change,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var ledger=await Load(ct);
            var result=change(ledger);
            if(result!=ImportResult.Added)return result;
            var events=ledger.Snapshot();
            if(events.Length>PilotLimit)return ImportResult.Invalid;
            await store.PutAsync(new FundingRecord{Id=LedgerId,Events=events},ct);
            return ImportResult.Added;
        }
        finally{gate.Release();}
    }
    public Task<ImportResult> Import(FundingReceipt row,CancellationToken ct=default)=>Change(l=>l.Import(row),ct);
    public Task<ImportResult> Import(FundingRefund row,CancellationToken ct=default)=>Change(l=>l.Import(row),ct);
    public Task<ImportResult> Allocate(FundingAllocation row,CancellationToken ct=default)=>Change(l=>l.Allocate(row),ct);
}
