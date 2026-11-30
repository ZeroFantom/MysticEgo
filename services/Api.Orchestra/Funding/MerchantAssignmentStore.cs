using Models.Data;

namespace MysticEgo.Api.Orchestra.Funding;

public sealed record MerchantAssignment(Guid Owner,string ShopId,bool Test,bool Revoked);
[Entity("mysticego.funding.merchant.assignments",1)]
public sealed class MerchantAssignmentRecord
{
    [EntityKey] public Guid Id {get;set;}
    public MerchantAssignment[] Entries {get;set;}=[];
}

// Administrative assignment is NOT proof of merchant ownership or authorization to collect payments.
// No credentials stored here. A single writer must own this pilot store.
public sealed class MerchantAssignmentStore(DynamicEntityStore store)
{
    private static readonly Guid Key=new("55d092f7-df48-48dc-97c8-b887b4e62dcb");
    private readonly SemaphoreSlim gate=new(1,1);
    private static bool Valid(MerchantAssignment e)=>e is not null&&e.Owner!=Guid.Empty&&
        e.ShopId is {Length:>0 and <=32}&&e.ShopId.All(c=>c is >= '0' and <= '9');
    private async Task<MerchantAssignment[]> Load(CancellationToken ct)
    {
        var row=await store.GetAsync<MerchantAssignmentRecord>(Key,ct);
        if(row is null)return [];
        if(row.Id!=Key||row.Entries is null||row.Entries.Length>2000||row.Entries.Any(x=>!Valid(x))||
           row.Entries.Select(x=>(x.ShopId,x.Test)).Distinct().Count()!=row.Entries.Length||
           row.Entries.Where(x=>!x.Revoked).GroupBy(x=>(x.Owner,x.Test)).Any(g=>g.Count()>1))
            throw new InvalidOperationException("Invalid merchant assignment store");
        return row.Entries;
    }
    public async Task<MerchantAssignment[]> List(Guid owner,CancellationToken ct=default)
    {
        if(owner==Guid.Empty)return [];
        await gate.WaitAsync(ct);
        try{return (await Load(ct)).Where(x=>x.Owner==owner).ToArray();}
        finally{gate.Release();}
    }
    public async Task<ImportResult> Assign(MerchantAssignment entry,CancellationToken ct=default)
    {
        if(!Valid(entry)||entry.Revoked)return ImportResult.Invalid;
        await gate.WaitAsync(ct);
        try{
            var entries=await Load(ct);
            var existing=entries.FirstOrDefault(x=>x.ShopId==entry.ShopId&&x.Test==entry.Test);
            if(existing is not null)return existing==entry?ImportResult.Duplicate:ImportResult.Conflict;
            if(entries.Length>=2000||entries.Any(x=>x.Owner==entry.Owner&&x.Test==entry.Test&&!x.Revoked))return ImportResult.Conflict;
            await store.PutAsync(new MerchantAssignmentRecord{Id=Key,Entries=[..entries,entry]},ct);
            return ImportResult.Added;
        }finally{gate.Release();}
    }
    public async Task<ImportResult> Revoke(Guid owner,string shop,bool test,CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try{
            var entries=await Load(ct);
            var row=entries.FirstOrDefault(x=>x.Owner==owner&&x.ShopId==shop&&x.Test==test);
            if(row is null)return ImportResult.Invalid;
            if(row.Revoked)return ImportResult.Duplicate;
            await store.PutAsync(new MerchantAssignmentRecord{Id=Key,Entries=entries.Select(x=>x==row?x with{Revoked=true}:x).ToArray()},ct);
            return ImportResult.Added;
        }finally{gate.Release();}
    }
}
