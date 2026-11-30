using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

public sealed class NearbyRooms(IConfiguration config,TimeProvider clock)
{
    private readonly object gate=new();
    private sealed record Policy(Guid Id,string Kind,string Label,string Key,Guid[] Allowed);
    private sealed record Member(Guid Account,Guid Room,string Alias,DateTimeOffset Expires,string? Revealed=null,DateTimeOffset? LastMessage=null);
    private sealed record Message(Guid Id,string Alias,string Text,DateTimeOffset At);
    public sealed record MessageView(Guid Id,string Alias,string Text,DateTimeOffset At,string? Nickname);
    public sealed record RoomView(string Kind,string Label,string Alias,DateTimeOffset Expires,int Participants,bool Revealed,MessageView[] Messages);
    public sealed record Status(bool Available,bool Enabled,RoomView? Room);
    private readonly HashSet<Guid> enabled=[];
    private readonly Dictionary<Guid,Member> members=[];
    private readonly Dictionary<Guid,List<Message>> rooms=[];
    public bool Available=>config.GetValue<bool>("Nearby:Enabled");
    private Policy? GetPolicy(Guid room){
        var section=config.GetSection("Nearby:Rooms:"+room.ToString("D"));
        var kind=section["Kind"];var label=section["Label"];var key=section["Key"];
        if(kind is not ("public" or "private" or "corporate")||label is not {Length:>0 and <=80}||label.Any(char.IsControl)||!NearbyProof.ValidKey(key))return null;
        var ids=new List<Guid>();
        var allowed=section["AllowedAccounts"]??"";
        if(allowed.Length>24000)return null;
        foreach(var s in allowed.Split(',',StringSplitOptions.TrimEntries|StringSplitOptions.RemoveEmptyEntries)){
            if(!Guid.TryParse(s,out var id)||id==Guid.Empty)return null;
            ids.Add(id);
        }
        return new(room,kind,label,key!,ids.ToArray());
    }
    private static bool Permitted(Policy p,Guid actor)=>p.Kind=="public"||p.Allowed.Contains(actor);
    private void Prune(DateTimeOffset now){
        foreach(var id in members.Where(x=>x.Value.Expires<=now||!Available||GetPolicy(x.Value.Room) is not { } p||!Permitted(p,x.Key)).Select(x=>x.Key).ToArray())members.Remove(id);
        foreach(var room in rooms.Keys.ToArray()){
            if(!members.Values.Any(x=>x.Room==room))rooms.Remove(room);
            else rooms[room].RemoveAll(m=>m.At<now.AddMinutes(-10));
        }
    }
    public bool SetEnabled(Guid actor,bool value){
        lock(gate){
            Prune(clock.GetUtcNow());
            if(!value){enabled.Remove(actor);members.Remove(actor);Prune(clock.GetUtcNow());return true;}
            if(!Available||enabled.Count>=2000&&!enabled.Contains(actor))return false;
            enabled.Add(actor);return true;
        }
    }
    public bool Renew(Guid actor,NearbyProof.Ticket ticket){
        lock(gate){
            var now=clock.GetUtcNow();Prune(now);
            if(!Available||!enabled.Contains(actor)||GetPolicy(ticket.RoomId) is not { } p||!Permitted(p,actor)||!NearbyProof.Verify(ticket,actor,now,p.Key))return false;
            var expiry=DateTimeOffset.FromUnixTimeSeconds(ticket.IssuedAt).AddSeconds(90);
            if(members.TryGetValue(actor,out var old)&&old.Room==p.Id){
                if(expiry>old.Expires)members[actor]=old with {Expires=expiry};
                return true;
            }
            // A stale ticket must not replace a newer membership.
            if(old is not null&&expiry<=old.Expires)return false;
            if(old is null&&members.Count>=500||!rooms.ContainsKey(p.Id)&&rooms.Count>=100)return false;
            var alias="Странник-"+Guid.NewGuid().ToString("N")[..12];
            members[actor]=new(actor,p.Id,alias,expiry);
            rooms.TryAdd(p.Id,[]);Prune(now);return true;
        }
    }
    public Status Read(Guid actor){
        lock(gate){
            var now=clock.GetUtcNow();Prune(now);
            if(!members.TryGetValue(actor,out var m)||GetPolicy(m.Room) is not { } p)return new(Available,enabled.Contains(actor),null);
            var peers=members.Values.Where(x=>x.Room==m.Room).ToArray();
            var messages=rooms[m.Room].Select(x=>new MessageView(x.Id,x.Alias,x.Text,x.At,peers.FirstOrDefault(q=>q.Alias==x.Alias)?.Revealed)).ToArray();
            return new(Available,true,new(p.Kind,p.Label,m.Alias,m.Expires,peers.Length,m.Revealed is not null,messages));
        }
    }
    public void Sweep(){lock(gate){Prune(clock.GetUtcNow());}}
    public bool Send(Guid actor,string alias,string? text){
        var value=text?.Trim()??"";
        if(value.Length is <1 or >500||value.Any(char.IsControl))return false;
        lock(gate){
            var now=clock.GetUtcNow();Prune(now);
            if(!members.TryGetValue(actor,out var m)||m.Alias!=alias||m.LastMessage is { } last&&now-last<TimeSpan.FromSeconds(2))return false;
            var list=rooms[m.Room];list.Add(new(Guid.NewGuid(),m.Alias,value,now));
            if(list.Count>100)list.RemoveAt(0);
            members[actor]=m with {LastMessage=now};return true;
        }
    }
    public bool Reveal(Guid actor,string alias,string? nickname){
        if(nickname is not null&&(nickname.Length is <1 or >80||nickname.Any(char.IsControl)))return false;
        lock(gate){
            Prune(clock.GetUtcNow());if(!members.TryGetValue(actor,out var m)||m.Alias!=alias)return false;
            members[actor]=m with {Revealed=nickname};return true;
        }
    }
}
public sealed class NearbyCleanup(NearbyRooms rooms):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken){
        using var timer=new PeriodicTimer(TimeSpan.FromSeconds(15));
        while(await timer.WaitForNextTickAsync(stoppingToken))rooms.Sweep();
    }
}

[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/nearby"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class NearbyController(NearbyRooms rooms,SocialService social):ControllerBase
{
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    public sealed record OptIn(bool Enabled);
    public sealed record TextInput(string Alias,string Text);
    public sealed record RevealInput(string Alias,bool RevealNickname);
    [HttpGet,SkipTool]public IActionResult Read()=>Actor() is Guid id?Ok(rooms.Read(id)):Forbid();
    [HttpGet("notice"),SkipTool]public IActionResult Notice(){
        if(Actor() is not Guid id)return Forbid();
        var room=rooms.Read(id).Room;
        return Ok(new {room=room is null?null:new {room.Kind,room.Label,room.Expires,room.Participants}});
    }
    [HttpPost("preference"),SkipTool,RequestSizeLimit(1024)]public IActionResult Preference(OptIn input)
        =>Actor() is Guid id?(rooms.SetEnabled(id,input.Enabled)?NoContent():Conflict()):Forbid();
    [HttpPost("renew"),SkipTool,RequestSizeLimit(2048)]public IActionResult Renew(NearbyProof.Ticket input)
        =>Actor() is Guid id?(rooms.Renew(id,input)?NoContent():Forbid()):Forbid();
    [HttpPost("message"),SkipTool,RequestSizeLimit(4096)]public IActionResult Send(TextInput input)
        =>Actor() is Guid id?(rooms.Send(id,input.Alias,input.Text)?NoContent():Conflict()):Forbid();
    [HttpPost("identity"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> Reveal(RevealInput input,CancellationToken ct){
        if(Actor() is not Guid id)return Forbid();
        string? nickname=null;
        if(input.RevealNickname){
            var profile=await social.FindProfile(id.ToString(),ct);
            if(profile is null||profile.AccountId!=id)return NotFound();
            nickname=profile.GameNickname;
        }
        return rooms.Reveal(id,input.Alias,nickname)?NoContent():Conflict();
    }
}
