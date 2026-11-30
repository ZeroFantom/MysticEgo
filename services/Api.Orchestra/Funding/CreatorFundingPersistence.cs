using Models.Data;

namespace MysticEgo.Api.Orchestra.Funding;

[Entity("mysticego.funding.creator",1)]
public sealed class CreatorFundingRecord
{
    [EntityKey] public Guid Id {get;set;}
    public CreatorFundingSnapshot Snapshot {get;set;}=new([],[],[]);
}

// One singleton writer per Orchestra; no active-active or public access.
public sealed class CreatorFundingPersistence(DynamicEntityStore store)
{
    private readonly SemaphoreSlim gate=new(1,1);
    private const int PilotLimit=2000;
    private async Task<CreatorFundingBook> Load(Guid owner,CancellationToken ct)
    {
        if(owner==Guid.Empty)throw new ArgumentException("Owner required",nameof(owner));
        var row=await store.GetAsync<CreatorFundingRecord>(owner,ct);
        if(row is null)return new CreatorFundingBook(owner);
        if(row.Id!=owner||row.Snapshot is null||row.Snapshot.Contributions is null||row.Snapshot.Returns is null||
           (long)row.Snapshot.Contributions.Length+row.Snapshot.Returns.Length>PilotLimit)
            throw new InvalidOperationException("Invalid creator funding record");
        return CreatorFundingBook.Restore(owner,row.Snapshot);
    }
    public async Task<CreatorGoalProgress[]> List(Guid owner,CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try{return (await Load(owner,ct)).List();}
        finally{gate.Release();}
    }
    private async Task<ImportResult> Change(Guid owner,Func<CreatorFundingBook,ImportResult> change,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var book=await Load(owner,ct);
            var result=change(book);
            if(result!=ImportResult.Added)return result;
            var snapshot=book.Snapshot();
            if((long)snapshot.Contributions.Length+snapshot.Returns.Length>PilotLimit)return ImportResult.Invalid;
            await store.PutAsync(new CreatorFundingRecord{Id=owner,Snapshot=snapshot},ct);
            return ImportResult.Added;
        }
        finally{gate.Release();}
    }
    public Task<ImportResult> AddGoal(Guid owner,CreatorGoal goal,CancellationToken ct=default)=>Change(owner,book=>{
        if(goal is null)return ImportResult.Invalid;
        var existing=book.Snapshot().Goals.FirstOrDefault(g=>g.Id==goal.Id);
        if(existing is not null)return existing==goal?ImportResult.Duplicate:ImportResult.Conflict;
        return book.AddGoal(goal)?ImportResult.Added:ImportResult.Invalid;
    },ct);
    // Trusted server adapter only; never accept an unverified payment as a confirmed event.
    public Task<ImportResult> Confirm(Guid owner,CreatorContribution row,CancellationToken ct=default)=>Change(owner,b=>b.Confirm(row),ct);
    public Task<ImportResult> ConfirmReturn(Guid owner,CreatorReturn row,CancellationToken ct=default)=>Change(owner,b=>b.ConfirmReturn(row),ct);
}
