using System.Net;
using System.Text.Json;
using MysticEgo.Api.Orchestra.Funding;
internal static class PaymentOrderSmoke
{
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Payment orders: "+reason);}
    private sealed class Provider(string body):HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
            =>Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent(body)});
    }
    public static async Task Run()
    {
        var owner=Guid.NewGuid();var other=Guid.NewGuid();var id=Guid.NewGuid();var payment=Guid.NewGuid();
        var book=new PaymentOrderBook();
        var order=new PaymentOrder(id,owner,"12345",10000,true,"Own digital service",null);
        Check(book.Create(order)==ImportResult.Added,"create");
        Check(book.Create(order)==ImportResult.Duplicate,"duplicate");
        Check(book.Create(order with{Amount=1})==ImportResult.Conflict,"immutable amount");
        Check(book.Find(other,id)==null&&book.Expectation(other,id)==null,"private order");
        Check(book.Expectation(owner,id)==null,"unbound order");
        Check(book.Bind(other,id,payment)==ImportResult.Invalid,"foreign binding");
        Check(book.Bind(owner,id,payment)==ImportResult.Added,"bind");
        Check(book.Bind(owner,id,payment)==ImportResult.Duplicate,"bind retry");
        Check(book.Bind(owner,id,Guid.NewGuid())==ImportResult.Conflict,"replace binding");
        var second=order with{Id=Guid.NewGuid(),Owner=other};
        Check(book.Create(second)==ImportResult.Added&&book.Bind(other,second.Id,payment)==ImportResult.Conflict,"unique payment");
        string Payload(string amount)=>JsonSerializer.Serialize(new{id=payment,status="succeeded",paid=true,test=true,recipient=new{account_id="12345"},amount=new{currency="RUB",value=amount},metadata=new{mysticego_order_id=id}});
        using var wrong=new HttpClient(new Provider(Payload("0.01")));
        Check(await book.Verify(owner,id,new YooPaymentVerifier(wrong),"mock-secret")==ImportResult.Invalid,"wrong amount");
        Check(book.Find(owner,id)?.Verified==false,"not paid");
        using var correct=new HttpClient(new Provider(Payload("100.00")));
        var verifier=new YooPaymentVerifier(correct);
        Check(await book.Verify(other,id,verifier,"mock-secret")==ImportResult.Invalid,"foreign verification");
        Check(await book.Verify(owner,id,verifier,"mock-secret")==ImportResult.Added,"verified");
        Check(await book.Verify(owner,id,verifier,"mock-secret")==ImportResult.Duplicate,"verification retry");
        Check(book.Find(owner,id)?.Verified==true,"verified status");
    }
}
