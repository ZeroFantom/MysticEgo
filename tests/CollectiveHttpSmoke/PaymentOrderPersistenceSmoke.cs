using Models.Data;
using System.Net;
using System.Text.Json;
using MysticEgo.Api.Orchestra.Funding;
internal static class PaymentOrderPersistenceSmoke
{
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Payment order persistence: "+reason);}
    private sealed class Provider(string body):HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
            =>Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent(body)});
    }
    public static async Task Run()
    {
        var tmp=Directory.CreateTempSubdirectory("payment-orders-").FullName;
        try{
            var cs="Data Source="+Path.Combine(tmp,"node.db");
            var owner=Guid.NewGuid();var other=Guid.NewGuid();var id=Guid.NewGuid();var payment=Guid.NewGuid();
            var order=new PaymentOrder(id,owner,"12345",10000,true,"Test order",null);
            var db=new PaymentOrderPersistence(new DynamicEntityStore(cs));
            Check(await db.Create(order)==ImportResult.Added,"create");
            Check(await db.Bind(owner,id,payment)==ImportResult.Added,"bind");
            var restart=new PaymentOrderPersistence(new DynamicEntityStore(cs));
            Check(await restart.Create(order)==ImportResult.Duplicate,"durable duplicate");
            Check(await restart.Find(other,id)==null&&(await restart.List(other)).Length==0,"owner scope");
            Check((await restart.Find(owner,id))?.PaymentId==payment,"durable binding");
            var second=order with{Id=Guid.NewGuid(),Owner=other};
            Check(await restart.Create(second)==ImportResult.Added,"second order");
            Check(await restart.Bind(other,second.Id,payment)==ImportResult.Conflict,"durable uniqueness");
            var body=JsonSerializer.Serialize(new{id=payment,status="succeeded",paid=true,test=true,recipient=new{account_id="12345"},amount=new{currency="RUB",value="100.00"},metadata=new{mysticego_order_id=id}});
            using var http=new HttpClient(new Provider(body));
            var verifier=new YooPaymentVerifier(http);
            Check(await restart.Verify(owner,id,verifier,"mock-secret")==ImportResult.Added,"verified");
            var final=new PaymentOrderPersistence(new DynamicEntityStore(cs));
            Check((await final.Find(owner,id))?.Verified==true,"durable verification");
            Check(await final.Verify(owner,id,verifier,"mock-secret")==ImportResult.Duplicate,"verified retry");
            Check((await final.List(owner)).Single().Order.Id==id,"owner list");
            try{PaymentOrderBook.Restore([new(order,null,true)]);throw new Exception("accepted invalid snapshot");}catch(InvalidOperationException){}
        }finally{try{Directory.Delete(tmp,true);}catch(IOException){}}
    }
}
