using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Api.Auth.Controllers;

// Default-off, single Auth process pilot. No raw number or code is persisted.
// Twilio service must be dedicated to this linking purpose.
public sealed class PhoneVerification(IConfiguration config,TimeProvider clock):IDisposable
{
    public const string Realm="verified-phone:v1";
    private readonly HttpClient http=new(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){Timeout=TimeSpan.FromSeconds(8),MaxResponseContentBufferSize=16384};
    private readonly SemaphoreSlim gate=new(1,1);
    private sealed record Pending(Guid Id,Guid User,Guid Session,string Subject,string Sid,DateTimeOffset Expires,int Attempts);
    private readonly Dictionary<Guid,Pending> pending=new();
    private readonly Dictionary<string,DateTimeOffset> destinationCooldown=new();
    private readonly Dictionary<Guid,DateTimeOffset> accountCooldown=new();
    private DateOnly day;private int sends;
    private string Service=>config["PhoneLink:ServiceSid"]??"";
    private string ApiKey=>config["PhoneLink:ApiKeySid"]??"";
    private string Secret=>config["PhoneLink:ApiKeySecret"]??"";
    private string IndexKey=>config["PhoneLink:IndexKey"]??"";
    private string[] Prefixes=>(config["PhoneLink:AllowedPrefixes"]??"").Split(',',StringSplitOptions.TrimEntries|StringSplitOptions.RemoveEmptyEntries);
    private int Limit=>config.GetValue("PhoneLink:DailySendLimit",20);
    public static bool NumberValid(string? s)=>s is {Length:>=8 and <=16}&&Regex.IsMatch(s,@"\A\+[1-9][0-9]{6,14}\z",RegexOptions.CultureInvariant);
    private static bool Sid(string? s,string prefix)=>s is {Length:34}&&s.StartsWith(prefix,StringComparison.Ordinal)&&s[2..].All(Uri.IsHexDigit);
    public bool Enabled=>config.GetValue<bool>("PhoneLink:Enabled")&&Sid(Service,"VA")&&Sid(ApiKey,"SK")&&
        Secret.Length is >=16 and <=256&&!Secret.Any(char.IsControl)&&IndexKey.Length==64&&IndexKey.All(Uri.IsHexDigit)&&
        Prefixes.Length is >=1 and <=20&&Prefixes.All(p=>Regex.IsMatch(p,@"\A\+[1-9][0-9]{0,5}\z"))&&Limit is >=1 and <=100;
    public static string Subject(string number,string hexKey)=>Convert.ToHexString(HMACSHA256.HashData(Convert.FromHexString(hexKey),Encoding.UTF8.GetBytes(number))).ToLowerInvariant();
    public sealed record Started(Guid ChallengeId,DateTimeOffset Expires);
    private void Prune(DateTimeOffset now){
        foreach(var k in pending.Where(x=>x.Value.Expires<=now).Select(x=>x.Key).ToArray())pending.Remove(k);
        foreach(var k in destinationCooldown.Where(x=>x.Value<=now).Select(x=>x.Key).ToArray())destinationCooldown.Remove(k);
        foreach(var k in accountCooldown.Where(x=>x.Value<=now).Select(x=>x.Key).ToArray())accountCooldown.Remove(k);
        var today=DateOnly.FromDateTime(now.UtcDateTime);if(today!=day){day=today;sends=0;}
    }
    private async Task<JsonDocument?> Post(string path,Dictionary<string,string> fields,CancellationToken ct){
        using var request=new HttpRequestMessage(HttpMethod.Post,"https://verify.twilio.com/v2/Services/"+Service+"/"+path);
        request.Headers.Authorization=new AuthenticationHeaderValue("Basic",Convert.ToBase64String(Encoding.UTF8.GetBytes(ApiKey+":"+Secret)));
        request.Content=new FormUrlEncodedContent(fields);
        try{
            using var response=await http.SendAsync(request,ct);
            if(!response.IsSuccessStatusCode)return null;
            return JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
        }catch(Exception e) when(e is HttpRequestException or JsonException||e is OperationCanceledException&&!ct.IsCancellationRequested){return null;}
    }
    private static string? Field(JsonElement data,string key)=>data.ValueKind==JsonValueKind.Object&&data.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString():null;
    public async Task<Started?> Start(Guid user,Guid session,string number,CancellationToken ct){
        if(!Enabled||user==Guid.Empty||session==Guid.Empty||!NumberValid(number)||!Prefixes.Any(p=>number.StartsWith(p,StringComparison.Ordinal)))return null;
        await gate.WaitAsync(ct);
        try{
            var now=clock.GetUtcNow();Prune(now);
            var subject=Subject(number,IndexKey);
            if(sends>=Limit||pending.Count>=100||accountCooldown.ContainsKey(user)||destinationCooldown.ContainsKey(subject)||pending.ContainsKey(user))return null;
            // Reserve even on network failure: a paid SMS may already have been delivered.
            sends++;accountCooldown[user]=now.AddMinutes(10);destinationCooldown[subject]=now.AddMinutes(10);
            using var doc=await Post("Verifications",new(){{"To",number},{"Channel","sms"}},ct);
            if(doc is null)return null;
            var body=doc.RootElement;var sid=Field(body,"sid");
            if(!Sid(sid,"VE")||Field(body,"status")!="pending"||Field(body,"to")!=number||Field(body,"service_sid")!=Service)return null;
            var item=new Pending(Guid.NewGuid(),user,session,subject,sid!,now.AddMinutes(5),0);
            pending[user]=item;return new(item.Id,item.Expires);
        }finally{gate.Release();}
    }
    public async Task<string?> Confirm(Guid user,Guid session,Guid challenge,string code,CancellationToken ct){
        if(!Enabled||code is null||!Regex.IsMatch(code,@"\A[0-9]{4,10}\z"))return null;
        await gate.WaitAsync(ct);
        try{
            var now=clock.GetUtcNow();Prune(now);
            if(!pending.TryGetValue(user,out var item)||item.Id!=challenge||item.Session!=session||item.Attempts>=3)return null;
            pending[user]=item with {Attempts=item.Attempts+1};
            using var doc=await Post("VerificationCheck",new(){{"VerificationSid",item.Sid},{"Code",code}},ct);
            if(doc is null)return null;
            var body=doc.RootElement;var number=Field(body,"to");
            if(Field(body,"status")!="approved")return null;
            pending.Remove(user);
            if(clock.GetUtcNow()>=item.Expires||Field(body,"sid")!=item.Sid||Field(body,"service_sid")!=Service||
               !NumberValid(number)||Subject(number!,IndexKey)!=item.Subject)return null;
            return item.Subject;
        }finally{gate.Release();}
    }
    public void Dispose(){http.Dispose();gate.Dispose();}
}
