using System.Net;
using System.Text.Json.Nodes;
sealed partial class CloudDesk {
    static readonly HttpClient publicDnsHttp=new(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){Timeout=TimeSpan.FromSeconds(8)};
    static async Task<(int status,string[] addresses)> PublicDnsQuery(string endpoint,string name,string type){
        using var request=new HttpRequestMessage(HttpMethod.Get,endpoint+"?name="+Uri.EscapeDataString(name)+"&type="+type);
        request.Headers.Accept.ParseAdd("application/dns-json");
        using var response=await publicDnsHttp.SendAsync(request);response.EnsureSuccessStatusCode();
        var payload=JsonNode.Parse(await response.Content.ReadAsStringAsync())!.AsObject();
        if(payload["Status"] is not JsonValue status||!status.TryGetValue<int>(out var code))throw new Exception("Некорректный DNS-ответ.");
        var rr=type=="A"?"1":"28";
        return (code,(payload["Answer"] as JsonArray??new()).OfType<JsonObject>().Where(r=>S(r,"type")==rr).Select(r=>S(r,"data")).Where(v=>IPAddress.TryParse(v,out _)).Distinct().ToArray());
    }
    static async Task<(string? error,string detail)> PublicDnsReady(string domain,string host,JsonArray ips,bool dual,
        Func<string,string,string,Task<(int status,string[] addresses)>>? query=null){
        var resolve=query??PublicDnsQuery;
        var details=new List<string>();bool confirmed=false,conflict=false;
        foreach(var endpoint in new[]{"https://cloudflare-dns.com/dns-query","https://dns.google/resolve"}){
            var provider=new Uri(endpoint).Host;
            // Every response can veto the deployment independently. A later
            // timeout must not erase a conflicting address already observed.
            async Task<(int status,string[] addresses)?> Probe(string type){
                try{
                    var reply=await resolve(endpoint,domain,type);
                    details.Add($"{provider}: {type} [{string.Join(", ",reply.addresses)}] (код {reply.status})");
                    if(reply.addresses.Any(ip=>type=="A"?!SameIp(ip,host):
                        !ips.OfType<JsonObject>().Any(x=>S(x,"type")=="ipv6"&&SameIp(S(x,"ip"),ip))))
                        conflict=true;
                    return reply;
                }catch(Exception){details.Add($"{provider}: {type} проверка недоступна");return null;}
            }
            var a=await Probe("A");
            var aaaa=await Probe("AAAA");
            // Confirmation still requires both successful query responses from
            // the same resolver; never combine partial answers across resolvers.
            if(a is {} ipv4&&aaaa is {} ipv6&&ipv4.status==0&&ipv6.status==0&&
                ipv4.addresses.Length>0&&ipv4.addresses.All(ip=>SameIp(ip,host))&&
                (!dual||ipv6.addresses.Length>0))confirmed=true;
        }
        return (conflict?"Публичный DNS содержит конфликтующий адрес.":!confirmed?"Записи ещё не подтверждены публичным DNS. Ожидаем автоматически.":null,string.Join(" · ",details));
    }
    // No network access: test the exact preflight evaluator with independent resolver failures.
    static async Task<int> PublicDnsSelftest(){
        const string host="192.0.2.10", foreign="192.0.2.11", v6="2001:db8::10";
        JsonArray ips=[new JsonObject{["type"]="ipv4",["ip"]=host},new JsonObject{["type"]="ipv6",["ip"]=v6}];
        static (int status,string[] addresses)? Answer(params string[] addresses)=>(0,addresses);
        var passed=0;
        async Task Test(string name,bool dual,string? errorPrefix,
            (int status,string[] addresses)? firstA,(int status,string[] addresses)? firstAaaa,
            (int status,string[] addresses)? secondA,(int status,string[] addresses)? secondAaaa){
            var calls=new List<(string endpoint,string type)>();
            Task<(int status,string[] addresses)> Query(string endpoint,string domain,string type){
                calls.Add((endpoint,type));
                var first=endpoint.Contains("cloudflare",StringComparison.Ordinal);
                var response=first?(type=="A"?firstA:firstAaaa):(type=="A"?secondA:secondAaaa);
                return response.HasValue?Task.FromResult(response.Value):Task.FromException<(int,string[])>(new HttpRequestException("synthetic timeout"));
            }
            var result=await PublicDnsReady("orchestra.example.org",host,ips,dual,Query);
            if((errorPrefix is null?result.error is not null:result.error?.StartsWith(errorPrefix,StringComparison.Ordinal)!=true)||calls.Count!=4)
                throw new Exception("Public DNS preflight selftest: "+name);
            passed++;
        }
        const string conflict="Публичный DNS содержит конфликтующий адрес.", waiting="Записи ещё не подтверждены";
        await Test("wrong A before AAAA timeout",true,conflict,Answer(foreign),null,Answer(host),Answer(v6));
        await Test("wrong AAAA after A timeout",true,conflict,null,Answer("2001:db8::11"),Answer(host),Answer(v6));
        await Test("one resolver fully confirms",true,null,null,null,Answer(host),Answer(v6));
        await Test("later conflict vetoes approval",true,conflict,Answer(host),Answer(v6),Answer(foreign),null);
        await Test("no combining across resolvers",true,waiting,Answer(host),null,null,Answer(v6));
        await Test("dual missing AAAA",true,waiting,Answer(host),Answer(),Answer(host),Answer());
        await Test("IPv4 with empty AAAA",false,null,Answer(host),Answer(),null,null);
        await Test("DNS status not successful",false,waiting,(2,new[]{host}),Answer(),null,null);
        await Test("both unavailable",false,waiting,null,null,null,null);
        return passed;
    }
}
