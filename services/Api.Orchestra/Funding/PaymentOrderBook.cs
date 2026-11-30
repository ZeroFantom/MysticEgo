namespace MysticEgo.Api.Orchestra.Funding;

public sealed record PaymentOrder(Guid Id,Guid Owner,string ShopId,long Amount,bool Test,string Description,Guid? GoalId);
public sealed record PaymentBinding(PaymentOrder Order,Guid PaymentId);
public sealed record PaymentOrderStatus(PaymentOrder Order,Guid? PaymentId,bool Verified);

// Pure server-side model. Caller must establish merchant ownership independently.
// No checkout, real payment execution, or ledger mutation.
public sealed class PaymentOrderBook
{
    private readonly object gate=new();
    private readonly Dictionary<Guid,PaymentOrderStatus> orders=new();
    private readonly Dictionary<Guid,Guid> payments=new();
    private const int Limit=2000;
    private static bool Valid(PaymentOrder row)=>row is not null&&row.Id!=Guid.Empty&&row.Owner!=Guid.Empty&&
        row.ShopId is {Length:>0 and <=32}&&row.ShopId.All(c=>c is >= '0' and <= '9')&&
        row.Amount is >0 and <=1_000_000_000_000&&row.Description is {Length:>0 and <=128}&&
        row.Description.Trim()==row.Description&&!row.Description.Any(char.IsControl)&&row.GoalId!=Guid.Empty;
    public ImportResult Create(PaymentOrder row)
    {
        if(!Valid(row))return ImportResult.Invalid;
        lock(gate){
            if(orders.TryGetValue(row.Id,out var old))return old.Order==row?ImportResult.Duplicate:ImportResult.Conflict;
            if(orders.Count>=Limit)return ImportResult.Invalid;
            orders.Add(row.Id,new(row,null,false));return ImportResult.Added;
        }
    }
    // Binding must come from the authenticated provider response to server-created checkout.
    public ImportResult Bind(Guid owner,Guid orderId,Guid paymentId)
    {
        if(owner==Guid.Empty||paymentId==Guid.Empty)return ImportResult.Invalid;
        lock(gate){
            if(!orders.TryGetValue(orderId,out var row)||row.Order.Owner!=owner)return ImportResult.Invalid;
            if(row.PaymentId is Guid old)return old==paymentId?ImportResult.Duplicate:ImportResult.Conflict;
            if(payments.ContainsKey(paymentId))return ImportResult.Conflict;
            payments.Add(paymentId,orderId);orders[orderId]=row with{PaymentId=paymentId};return ImportResult.Added;
        }
    }
    public PaymentOrderStatus[] Snapshot(){lock(gate)return orders.Values.ToArray();}
    // Persisted state is trusted storage, never a client payload.
    public static PaymentOrderBook Restore(PaymentOrderStatus[] rows)
    {
        if(rows is null||rows.Length>Limit)throw new InvalidOperationException("Invalid payment order snapshot");
        var book=new PaymentOrderBook();
        foreach(var row in rows){
            if(row is null||book.Create(row.Order)!=ImportResult.Added||
               row.PaymentId is Guid id&&book.Bind(row.Order.Owner,row.Order.Id,id)!=ImportResult.Added||
               row.Verified&&row.PaymentId is null)throw new InvalidOperationException("Invalid stored payment order");
            if(row.Verified&&book.Confirm(row.Order.Owner,new(row.PaymentId!.Value,row.Order.Id,row.Order.Amount,row.Order.Test))!=ImportResult.Added)
                throw new InvalidOperationException("Invalid stored verification");
        }
        return book;
    }
    public PaymentOrderStatus? Find(Guid owner,Guid orderId)
    {
        lock(gate)return orders.TryGetValue(orderId,out var row)&&row.Order.Owner==owner?row:null;
    }
    public YooPaymentExpectation? Expectation(Guid owner,Guid orderId)
    {
        var row=Find(owner,orderId);
        return row?.PaymentId is Guid payment?new(payment,row.Order.ShopId,row.Order.Id,row.Order.Amount,row.Order.Test):null;
    }
    // Only call after successful independent YooPaymentVerifier.Verify.
    internal ImportResult Confirm(Guid owner,YooVerifiedPayment verified)
    {
        if(verified is null)return ImportResult.Invalid;
        lock(gate){
            if(!orders.TryGetValue(verified.OrderId,out var row)||row.Order.Owner!=owner||
               row.PaymentId!=verified.PaymentId||row.Order.Amount!=verified.Amount||row.Order.Test!=verified.Test)
                return ImportResult.Invalid;
            if(row.Verified)return ImportResult.Duplicate;
            orders[verified.OrderId]=row with{Verified=true};return ImportResult.Added;
        }
    }
    public async Task<ImportResult> Verify(Guid owner,Guid orderId,YooPaymentVerifier verifier,string secret,CancellationToken ct=default)
    {
        var expected=Expectation(owner,orderId);
        if(expected is null)return ImportResult.Invalid;
        var verified=await verifier.Verify(expected,secret,ct);
        return verified is null?ImportResult.Invalid:Confirm(owner,verified);
    }
}
