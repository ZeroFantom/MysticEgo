using System.Globalization;
using System.Net;
using System.Text.Json;
namespace Models.Autorization.Services;

public enum MessengerPollResult { Success, CursorLost, RefreshKey, Restart, Conflict, Error }
public sealed record MessengerPollBatch(MessengerPollResult Result,string? Cursor,IReadOnlyList<VerifiedMessengerUpdate> Updates);
/// <summary>Ephemeral VK credentials; never persisted or formatted.</summary>
public sealed class VkPollingSession
{
    internal VkPollingSession(MessengerRealm realm,Uri server,string key,string cursor){Realm=realm;Server=server;Key=key;Cursor=cursor;}
    public MessengerRealm Realm { get; }
    public string Cursor { get; }
    internal Uri Server { get; }
    internal string Key { get; }
}
/// <summary>Outbound-only fixed provider transport. No user URL, redirects or public event injection. Never log requests/errors.</summary>
public sealed class MessengerPollingClient : IDisposable
{
    private readonly HttpClient http;
    private const int Wait=25, MaxUpdates=100;
    public MessengerPollingClient():this(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false}){}
    public MessengerPollingClient(HttpMessageHandler handler)=>http=new(handler){Timeout=TimeSpan.FromSeconds(35),MaxResponseContentBufferSize=1_048_576};
    public static bool ValidToken(MessengerRealm realm,string? token)
    {
        if(!realm.Valid||token is not {Length:>=16 and <=512})return false;
        if(realm.Provider=="vk")return token.All(c=>char.IsAsciiLetterOrDigit(c)||c is '_' or '-' or '.');
        var prefix=realm.BotId+":";
        return token.StartsWith(prefix,StringComparison.Ordinal)&&token.Length-prefix.Length>=16&&token[prefix.Length..].All(c=>char.IsAsciiLetterOrDigit(c)||c is '_' or '-');
    }
    internal static string? Cursor(JsonElement root,string name)
    {
        if(!root.TryGetProperty(name,out var value))return null;
        var text=value.ValueKind==JsonValueKind.String?value.GetString():value.ValueKind==JsonValueKind.Number?value.GetRawText():null;
        return ValidCursor(text)?text:null;
    }
    public static bool ValidCursor(string? text)=>text is {Length:>0 and <=20}&&text.All(char.IsAsciiDigit)&&ulong.TryParse(text,NumberStyles.None,CultureInfo.InvariantCulture,out var number)&&number.ToString(CultureInfo.InvariantCulture)==text;
    internal static Uri? VkServer(string? raw)
    {
        if(raw is not {Length:>0 and <=512}||!Uri.TryCreate(raw,UriKind.Absolute,out var uri)||uri.Scheme!="https"||!uri.IsDefaultPort||
            uri.UserInfo.Length!=0||uri.Query.Length!=0||uri.Fragment.Length!=0||uri.IdnHost is not ("lp.vk.com" or "lp.vk.ru")||uri.AbsolutePath.Length<2||
            !uri.AbsolutePath.All(c=>char.IsAsciiLetterOrDigit(c)||c is '/' or '-' or '_')||raw.Contains('\\')||raw.Contains('%'))return null;
        return uri;
    }
    private static bool ValidKey(string? key)=>key is {Length:>0 and <=512}&&key.All(c=>char.IsAsciiLetterOrDigit(c)||c is '_' or '-' or '.');
    private static MessengerPollBatch Empty(MessengerPollResult result,string? cursor=null)=>new(result,cursor,[]);
    private async Task<(HttpStatusCode Status,JsonDocument? Json)> Request(HttpRequestMessage req,CancellationToken ct)
    {
        try
        {
            using var response=await http.SendAsync(req,ct);
            if(!response.IsSuccessStatusCode)return(response.StatusCode,null);
            using var stream=await response.Content.ReadAsStreamAsync(ct);
            return(response.StatusCode,await JsonDocument.ParseAsync(stream,new JsonDocumentOptions{MaxDepth=32},ct));
        }
        catch(Exception ex) when(ex is HttpRequestException or JsonException or InvalidOperationException or ArgumentException or IOException||ex is OperationCanceledException&&!ct.IsCancellationRequested){return(0,null);}
    }
    public async Task<VkPollingSession?> OpenVk(MessengerRealm realm,string token,CancellationToken ct)
    {
        if(realm.Provider!="vk"||!ValidToken(realm,token))return null;
        using var request=new HttpRequestMessage(HttpMethod.Post,"https://api.vk.com/method/groups.getLongPollServer"){
            Content=new FormUrlEncodedContent(new Dictionary<string,string>{{"group_id",realm.BotId},{"access_token",token},{"v","5.199"}})};
        var result=await Request(request,ct);using var document=result.Json;
        if(document is null||!TelegramIdentityProof.UniqueObject(document.RootElement)||document.RootElement.TryGetProperty("error",out _)||
            !document.RootElement.TryGetProperty("response",out var data)||!TelegramIdentityProof.UniqueObject(data)||
            VkServer(TelegramIdentityProof.Text(data,"server")) is not { } server||TelegramIdentityProof.Text(data,"key") is not { } key||!ValidKey(key)||Cursor(data,"ts") is not { } cursor)return null;
        return new(realm,server,key,cursor);
    }
    public async Task<MessengerPollBatch> PollVk(VkPollingSession session,string cursor,CancellationToken ct)
    {
        if(session.Realm.Provider!="vk"||!ValidCursor(cursor)||!ValidKey(session.Key)||VkServer(session.Server.AbsoluteUri) is null)return Empty(MessengerPollResult.Error);
        using var request=new HttpRequestMessage(HttpMethod.Get,new UriBuilder(session.Server){Query="act=a_check&wait="+Wait+"&key="+Uri.EscapeDataString(session.Key)+"&ts="+cursor}.Uri);
        var result=await Request(request,ct);using var document=result.Json;
        if(document is null||!TelegramIdentityProof.UniqueObject(document.RootElement))return Empty(MessengerPollResult.Error);
        var root=document.RootElement;
        if(root.TryGetProperty("failed",out var failed))
        {
            if(failed.ValueKind!=JsonValueKind.Number||!failed.TryGetInt32(out var code)||root.TryGetProperty("updates",out _))return Empty(MessengerPollResult.Error);
            return code switch{1 when Cursor(root,"ts") is { } next=>Empty(MessengerPollResult.CursorLost,next),2=>Empty(MessengerPollResult.RefreshKey),3=>Empty(MessengerPollResult.Restart),_=>Empty(MessengerPollResult.Error)};
        }
        if(Cursor(root,"ts") is not { } ts||!root.TryGetProperty("updates",out var updates)||updates.ValueKind!=JsonValueKind.Array||updates.GetArrayLength()>MaxUpdates)return Empty(MessengerPollResult.Error);
        var verified=new List<VerifiedMessengerUpdate>();
        foreach(var item in updates.EnumerateArray())
        {
            // Even a trusted poll connection cannot route a different community.
            if(!TelegramIdentityProof.UniqueObject(item)||!item.TryGetProperty("group_id",out var group)||group.ValueKind!=JsonValueKind.Number||
                !group.TryGetInt64(out var groupId)||groupId.ToString(CultureInfo.InvariantCulture)!=session.Realm.BotId||item.GetRawText().Length>65536)continue;
            verified.Add(new(session.Realm,item,true));
        }
        return new(MessengerPollResult.Success,ts,verified);
    }
    public async Task<MessengerPollBatch> PollTelegram(MessengerRealm realm,string token,string? offset,bool groupEnabled,CancellationToken ct)
    {
        if(realm.Provider!="telegram"||!ValidToken(realm,token)||offset is not null&&(!ValidCursor(offset)||!long.TryParse(offset,out _)))return Empty(MessengerPollResult.Error);
        var fields=new Dictionary<string,string>{{"limit","20"},{"timeout",Wait.ToString(CultureInfo.InvariantCulture)},{"allowed_updates",groupEnabled?"[\"message\",\"callback_query\"]":"[\"message\"]"}};
        if(offset is not null)fields["offset"]=offset;
        using var request=new HttpRequestMessage(HttpMethod.Post,"https://api.telegram.org/bot"+token+"/getUpdates"){Content=new FormUrlEncodedContent(fields)};
        var result=await Request(request,ct);using var document=result.Json;
        if(result.Status==HttpStatusCode.Conflict)return Empty(MessengerPollResult.Conflict);
        if(document is null||!TelegramIdentityProof.UniqueObject(document.RootElement))return Empty(MessengerPollResult.Error);
        var root=document.RootElement;
        if(!root.TryGetProperty("ok",out var ok)||ok.ValueKind!=JsonValueKind.True||!root.TryGetProperty("result",out var updates)||updates.ValueKind!=JsonValueKind.Array||updates.GetArrayLength()>MaxUpdates)return Empty(MessengerPollResult.Error);
        var next=offset is null?0:long.Parse(offset,CultureInfo.InvariantCulture);var verified=new SortedDictionary<long,VerifiedMessengerUpdate>();
        foreach(var item in updates.EnumerateArray())
        {
            if(!TelegramIdentityProof.UniqueObject(item)||!item.TryGetProperty("update_id",out var updateId)||updateId.ValueKind!=JsonValueKind.Number||!updateId.TryGetInt64(out var id)||id<=0||id==long.MaxValue)return Empty(MessengerPollResult.Error);
            if(offset is not null&&id<long.Parse(offset,CultureInfo.InvariantCulture))continue;
            next=Math.Max(next,id+1);if(item.GetRawText().Length<=65536)verified.TryAdd(id,new(realm,item,true));
        }
        return new(MessengerPollResult.Success,next==0?null:next.ToString(CultureInfo.InvariantCulture),verified.Values.ToArray());
    }
    public void Dispose()=>http.Dispose();
}
