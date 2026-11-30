using System.Globalization;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace MysticEgo.Api.Orchestra.Funding;

// A trusted server must supply an existing order and its own merchant credentials.
// No public endpoint, credential persistence, payment creation or ledger writes.
public sealed record YooPaymentExpectation(Guid PaymentId,string ShopId,Guid OrderId,long Amount,bool Test);
public sealed record YooVerifiedPayment(Guid PaymentId,Guid OrderId,long Amount,bool Test);
public sealed class YooPaymentVerifier(HttpClient http)
{
    private static bool Shop(string? value)=>value is {Length:>0 and <=32}&&value.All(c=>c is >= '0' and <= '9');
    private static bool Valid(YooPaymentExpectation e)=>e is not null&&e.PaymentId!=Guid.Empty&&e.OrderId!=Guid.Empty&&Shop(e.ShopId)&&e.Amount is >0 and <=1_000_000_000_000;
    private static string? Str(JsonElement e,string key)=>e.ValueKind==JsonValueKind.Object&&e.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString():null;
    private static bool Bool(JsonElement e,string key,bool expected)=>e.ValueKind==JsonValueKind.Object&&e.TryGetProperty(key,out var v)&&v.ValueKind==(expected?JsonValueKind.True:JsonValueKind.False);
    private static bool Child(JsonElement e,string key,out JsonElement v){v=default;return e.ValueKind==JsonValueKind.Object&&e.TryGetProperty(key,out v)&&v.ValueKind==JsonValueKind.Object;}
    internal static bool Minor(string? value,out long amount)
    {
        amount=0;
        if(value is null||value.Length>14)return false;
        var p=value.Split('.');
        if(p.Length!=2||p[0].Length==0||p[1].Length!=2||p.Any(s=>!s.All(c=>c is >= '0' and <= '9')))return false;
        if(!long.TryParse(p[0],NumberStyles.None,CultureInfo.InvariantCulture,out var rubles)||rubles>10_000_000_000)return false;
        amount=rubles*100+(p[1][0]-'0')*10+p[1][1]-'0';
        return amount is >0 and <=1_000_000_000_000;
    }
    public static YooVerifiedPayment? Validate(JsonElement root,YooPaymentExpectation expected)
    {
        if(!Valid(expected)||!Guid.TryParseExact(Str(root,"id"),"D",out var id)||id!=expected.PaymentId||
           Str(root,"status")!="succeeded"||!Bool(root,"paid",true)||!Bool(root,"test",expected.Test)||
           !Child(root,"recipient",out var recipient)||Str(recipient,"account_id")!=expected.ShopId||
           !Child(root,"amount",out var amount)||Str(amount,"currency")!="RUB"||
           !Minor(Str(amount,"value"),out var minor)||minor!=expected.Amount||
           !Child(root,"metadata",out var metadata)||!Guid.TryParseExact(Str(metadata,"mysticego_order_id"),"D",out var order)||order!=expected.OrderId)
            return null;
        return new(id,order,minor,expected.Test);
    }
    public async Task<YooVerifiedPayment?> Verify(YooPaymentExpectation expected,string secret,CancellationToken ct=default)
    {
        if(!Valid(expected)||string.IsNullOrWhiteSpace(secret)||secret.Length>512||secret.Any(char.IsControl))return null;
        using var request=new HttpRequestMessage(HttpMethod.Get,"https://api.yookassa.ru/v3/payments/"+expected.PaymentId.ToString("D"));
        request.Headers.Authorization=new AuthenticationHeaderValue("Basic",Convert.ToBase64String(Encoding.UTF8.GetBytes(expected.ShopId+":"+secret)));
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);timeout.CancelAfter(TimeSpan.FromSeconds(10));
        using var response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
        if(!response.IsSuccessStatusCode)return null;
        if(response.Content.Headers.ContentLength>65536)return null;
        await using var stream=await response.Content.ReadAsStreamAsync(timeout.Token);
        using var buffer=new MemoryStream();
        var bytes=new byte[4096];
        while(true){
            int read=await stream.ReadAsync(bytes.AsMemory(),timeout.Token);
            if(read==0)break;
            if(buffer.Length+read>65536)return null;
            buffer.Write(bytes,0,read);
        }
        try{using var json=JsonDocument.Parse(buffer.ToArray());return Validate(json.RootElement,expected);}
        catch(JsonException){return null;}
    }
    // Production composition must use this factory (no redirect or cookies).
    public static HttpClient CreateClient()=>new(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){Timeout=TimeSpan.FromSeconds(10)};
}
