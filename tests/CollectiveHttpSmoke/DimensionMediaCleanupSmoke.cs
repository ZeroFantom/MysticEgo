using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using MysticEgo.Api.Orchestra.Controllers;
internal static class DimensionMediaCleanupSmoke
{
    private sealed class Clock:TimeProvider{public DateTimeOffset Now=DateTimeOffset.FromUnixTimeSeconds(2000000000);public override DateTimeOffset GetUtcNow()=>Now;}
    private static void Check(bool ok,string why){if(!ok)throw new Exception("Media cleanup: "+why);}
    private sealed class Fixture(string[] names):HttpMessageHandler{
        public List<string> Deleted=[];
        public bool FailList;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct){
            Check(request.RequestUri!.Scheme=="https"&&request.Headers.Authorization?.Scheme=="Bearer","authenticated HTTPS");
            var token=request.Headers.Authorization!.Parameter!.Split('.')[1].Replace('-','+').Replace('_','/');
            using var claims=JsonDocument.Parse(Convert.FromBase64String(token+new string('=',(4-token.Length%4)%4)));
            var video=claims.RootElement.GetProperty("video");
            if(request.RequestUri.AbsolutePath.EndsWith("/ListRooms")){
                Check(video.GetProperty("roomList").GetBoolean()&&!video.TryGetProperty("roomCreate",out _),"list least privilege");
                return new HttpResponseMessage(FailList?HttpStatusCode.ServiceUnavailable:HttpStatusCode.OK){Content=new StringContent(JsonSerializer.Serialize(new{rooms=names.Select(n=>new{name=n})}))};
            }
            Check(request.RequestUri.AbsolutePath.EndsWith("/DeleteRoom")&&video.GetProperty("roomCreate").GetBoolean(),"delete grant");
            using var body=JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));Deleted.Add(body.RootElement.GetProperty("room").GetString()!);
            return new HttpResponseMessage(HttpStatusCode.OK);
        }
    }
    public static async Task Run(){
        var clock=new Clock();var health=new DimensionMediaHealth(clock);
        Check(!health.Ready,"not ready by default");health.Success();Check(health.Ready,"healthy");
        clock.Now=clock.Now.AddSeconds(21);Check(!health.Ready,"health expires");health.Success();health.Fail();Check(!health.Ready,"failure blocks");
        var id=Guid.NewGuid();var current=DimensionMedia.RoomName(id,Guid.NewGuid());var old=DimensionMedia.RoomName(id,Guid.NewGuid());var legacy="mysticego-dimension-"+id.ToString("N");
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["ParallelDimensions:Media:DedicatedServer"]="true",["ParallelDimensions:Media:Url"]="wss://media.example.invalid",
            ["ParallelDimensions:Media:ApiKey"]="fixture_key",["ParallelDimensions:Media:ApiSecret"]=new string('s',48)
        }).Build();
        var handler=new Fixture([current,old,legacy,"unrelated-room","mysticego-dimension-not-a-guid"]);
        using var client=new HttpClient(handler);var service=new DimensionMediaReconciler(client,config,clock);
        await service.Reconcile(()=>Task.FromResult(new[]{current}),CancellationToken.None);
        Check(handler.Deleted.Count==2&&handler.Deleted.Contains(old)&&handler.Deleted.Contains(legacy),"delete obsolete only");
        handler.Deleted.Clear();handler.FailList=true;
        try{await service.Reconcile(()=>Task.FromResult(Array.Empty<string>()),CancellationToken.None);throw new Exception("expected failure");}
        catch(HttpRequestException){}
        Check(handler.Deleted.Count==0,"failed listing does not delete");
    }
}
