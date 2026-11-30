using System.Net;
using System.Text;
using System.Text.Json;
using MysticEgo.Api.Orchestra.Funding;
internal static class YooPaymentSmoke
{
    private static void Check(bool ok,string name){if(!ok)throw new Exception("Yoo payment: "+name);}
    private sealed class Handler(string payload):HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Check(request.Method==HttpMethod.Get&&request.RequestUri!.Host=="api.yookassa.ru","read-only fixed host");
            Check(request.Headers.Authorization?.Scheme=="Basic","merchant auth");
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent(payload,Encoding.UTF8,"application/json")});
        }
    }
    public static async Task Run()
    {
        var expected=new YooPaymentExpectation(Guid.NewGuid(),"12345",Guid.NewGuid(),12345,true);
        string Payload(string status="succeeded",string value="123.45",string currency="RUB",string shop="12345",bool test=true,bool paid=true,Guid? order=null,Guid? id=null)=>JsonSerializer.Serialize(new{id=id??expected.PaymentId,status,paid,test,recipient=new{account_id=shop},amount=new{value,currency},metadata=new{mysticego_order_id=order??expected.OrderId}});
        YooVerifiedPayment? Parse(string payload){using var doc=JsonDocument.Parse(payload);return YooPaymentVerifier.Validate(doc.RootElement,expected);}
        Check(Parse(Payload())==new YooVerifiedPayment(expected.PaymentId,expected.OrderId,12345,true),"valid");
        foreach(var bad in new[]{Payload(status:"pending"),Payload(value:"123.46"),Payload(currency:"USD"),Payload(shop:"12346"),Payload(test:false),Payload(paid:false),Payload(order:Guid.NewGuid()),Payload(id:Guid.NewGuid()),Payload(value:"123.450"),"{}"})Check(Parse(bad)==null,"reject mismatched fields");
        using var http=new HttpClient(new Handler(Payload()));
        Check(await new YooPaymentVerifier(http).Verify(expected,"test-secret") is not null,"mock provider fetch");
        using var oversized=new HttpClient(new Handler(new string('x',65537)));
        Check(await new YooPaymentVerifier(oversized).Verify(expected,"test-secret")==null,"bounded response");
    }
}
