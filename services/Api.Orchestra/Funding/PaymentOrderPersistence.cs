using Models.Data;

namespace MysticEgo.Api.Orchestra.Funding;

[Entity("mysticego.funding.orders",1)]
public sealed class PaymentOrderRecord
{
    [EntityKey] public Guid Id {get;set;}
    public PaymentOrderStatus[] Orders {get;set;}=[];
}

// Single writer pilot; do not instantiate multiple writers or expose direct mutation over HTTP.
public sealed class PaymentOrderPersistence(DynamicEntityStore store)
{
    private static readonly Guid StoreId=new("28f94b68-a316-45e8-bad0-5e7fa516b1db");
    private readonly SemaphoreSlim gate=new(1,1);
    private async Task<PaymentOrderBook> Load(CancellationToken ct)
    {
        var row=await store.GetAsync<PaymentOrderRecord>(StoreId,ct);
        if(row is null)return new PaymentOrderBook();
        if(row.Id!=StoreId)throw new InvalidOperationException("Invalid payment order record");
        return PaymentOrderBook.Restore(row.Orders);
    }
    private async Task<ImportResult> Change(Func<PaymentOrderBook,ImportResult> action,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try{
            var book=await Load(ct);
            var result=action(book);
            if(result==ImportResult.Added)await store.PutAsync(new PaymentOrderRecord{Id=StoreId,Orders=book.Snapshot()},ct);
            return result;
        }finally{gate.Release();}
    }
    public Task<ImportResult> Create(PaymentOrder order,CancellationToken ct=default)=>Change(b=>b.Create(order),ct);
    public Task<ImportResult> Bind(Guid owner,Guid order,Guid payment,CancellationToken ct=default)=>Change(b=>b.Bind(owner,order,payment),ct);
    public async Task<PaymentOrderStatus[]> List(Guid owner,CancellationToken ct=default)
    {
        if(owner==Guid.Empty)return [];
        await gate.WaitAsync(ct);
        try{return (await Load(ct)).Snapshot().Where(x=>x.Order.Owner==owner).ToArray();}
        finally{gate.Release();}
    }
    public async Task<PaymentOrderStatus?> Find(Guid owner,Guid order,CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try{return (await Load(ct)).Find(owner,order);}
        finally{gate.Release();}
    }
    public async Task<ImportResult> Verify(Guid owner,Guid order,YooPaymentVerifier verifier,string secret,CancellationToken ct=default)
    {
        YooPaymentExpectation? expected;
        await gate.WaitAsync(ct);
        try{expected=(await Load(ct)).Expectation(owner,order);}
        finally{gate.Release();}
        if(expected is null)return ImportResult.Invalid;
        var confirmed=await verifier.Verify(expected,secret,ct);
        if(confirmed is null)return ImportResult.Invalid;
        return await Change(b=>b.Expectation(owner,order)==expected?b.Confirm(owner,confirmed):ImportResult.Conflict,ct);
    }
}
