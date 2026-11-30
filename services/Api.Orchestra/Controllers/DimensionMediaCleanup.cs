using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MysticEgo.Api.Orchestra.Controllers;

public sealed class DimensionMediaHealth(TimeProvider clock)
{
    private long healthyUntil;
    public bool Ready=>clock.GetUtcNow().Ticks<Interlocked.Read(ref healthyUntil);
    public void Success()=>Interlocked.Exchange(ref healthyUntil,clock.GetUtcNow().AddSeconds(20).Ticks);
    public void Fail()=>Interlocked.Exchange(ref healthyUntil,0);
}

// Dedicated SFU only. Never operate on other room namespaces.
public sealed class DimensionMediaReconciler(HttpClient client,IConfiguration config,TimeProvider clock)
{
    private (Uri Origin,string Key,string Secret)? Settings(){
        if(!config.GetValue<bool>("ParallelDimensions:Media:DedicatedServer"))return null;
        var url=config["ParallelDimensions:Media:Url"];var key=config["ParallelDimensions:Media:ApiKey"];var secret=config["ParallelDimensions:Media:ApiSecret"];
        if(!Uri.TryCreate(url,UriKind.Absolute,out var uri)||uri.Scheme!="wss"||uri.UserInfo.Length!=0||uri.AbsolutePath!="/"||uri.Query.Length!=0||uri.Fragment.Length!=0||
           key is not {Length:>=6 and <=128}||!Regex.IsMatch(key,@"\A[A-Za-z0-9_-]+\z")||secret is not {Length:>=32 and <=256}||secret.Any(char.IsControl))return null;
        return (new UriBuilder(uri){Scheme="https",Port=uri.IsDefaultPort?-1:uri.Port}.Uri,key,secret);
    }
    private string Token(string key,string secret,bool list){
        var now=clock.GetUtcNow();
        var header=DimensionMedia.Encode(JsonSerializer.SerializeToUtf8Bytes(new{alg="HS256",typ="JWT"}));
        var body=DimensionMedia.Encode(JsonSerializer.SerializeToUtf8Bytes(new{iss=key,sub="mysticego-room-reconciler",nbf=now.ToUnixTimeSeconds(),exp=now.AddSeconds(30).ToUnixTimeSeconds(),video=list?new Dictionary<string,bool>{{"roomList",true}}:new Dictionary<string,bool>{{"roomCreate",true}}}));
        var data=header+"."+body;
        return data+"."+DimensionMedia.Encode(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret),Encoding.ASCII.GetBytes(data)));
    }
    private async Task<HttpResponseMessage> Post(string method,object body,bool list,CancellationToken ct){
        var settings=Settings()??throw new InvalidOperationException("Media endpoint not configured");
        using var request=new HttpRequestMessage(HttpMethod.Post,new Uri(settings.Origin,"/twirp/livekit.RoomService/"+method));
        request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",Token(settings.Key,settings.Secret,list));
        request.Content=JsonContent.Create(body);
        return await client.SendAsync(request,ct);
    }
    public async Task Reconcile(Func<Task<string[]>> active,CancellationToken ct){
        // List first. A new session created after the list must not be deleted from a stale snapshot.
        using var response=await Post("ListRooms",new{},true,ct);
        response.EnsureSuccessStatusCode();
        using var doc=JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
        var root=doc.RootElement;
        if(root.ValueKind!=JsonValueKind.Object)throw new InvalidOperationException("Invalid SFU response");
        var names=new HashSet<string>(StringComparer.Ordinal);
        if(root.TryGetProperty("rooms",out var rooms)){
            if(rooms.ValueKind!=JsonValueKind.Array||rooms.GetArrayLength()>1000)throw new InvalidOperationException("Invalid SFU room list");
            foreach(var room in rooms.EnumerateArray()){
                if(!room.TryGetProperty("name",out var n)||n.ValueKind!=JsonValueKind.String)throw new InvalidOperationException("Invalid SFU room name");
                var name=n.GetString();if(DimensionMedia.ManagedRoom(name))names.Add(name!);
            }
        }else if(root.EnumerateObject().Any())throw new InvalidOperationException("Invalid SFU response");
        var current=(await active()).ToHashSet(StringComparer.Ordinal);
        foreach(var obsolete in names.Where(n=>!current.Contains(n))){
            using var deleted=await Post("DeleteRoom",new{room=obsolete},false,ct);
            if(deleted.StatusCode!=HttpStatusCode.NotFound)deleted.EnsureSuccessStatusCode();
        }
    }
}
public sealed class DimensionMediaCleanup(IHttpClientFactory clients,IConfiguration config,ParallelDimensions rooms,DimensionPersistence persistence,DimensionMediaHealth health,ILogger<DimensionMediaCleanup> logger):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken){
        using var timer=new PeriodicTimer(TimeSpan.FromSeconds(5));
        do{
            if(!config.GetValue<bool>("ParallelDimensions:Media:DedicatedServer")){health.Fail();continue;}
            try{
                using var client=clients.CreateClient("dimension-media-admin");
                var reconciler=new DimensionMediaReconciler(client,config,TimeProvider.System);
                await reconciler.Reconcile(()=>persistence.Read(()=>config.GetValue<bool>("ParallelDimensions:Enabled")&&config.GetValue<bool>("ParallelDimensions:Media:Enabled")?rooms.ActiveMediaRooms():[],stoppingToken),stoppingToken);
                health.Success();
            }catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested){break;}
            catch(Exception){health.Fail();logger.LogWarning("Dimension media reconciliation failed; new admissions blocked.");}
        }while(await timer.WaitForNextTickAsync(stoppingToken));
        health.Fail();
    }
}
