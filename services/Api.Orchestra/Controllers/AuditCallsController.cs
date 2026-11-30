using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MysticEgo.Distributed;
using MysticEgo.Soul;
using Models.Commands;

namespace MysticEgo.Api.Orchestra.Controllers;

// Single-process pilot. Signaling is short-lived and never written to the database or journal.
public sealed class AuditCallRegistry(TimeProvider clock)
{
    public sealed record Call(Guid Id,Guid Caller,Guid Callee,string Kind,string Phase,DateTimeOffset Expires,string? Offer=null,string? Answer=null);
    public sealed record View(Guid Id,Guid Peer,bool Incoming,string Kind,string Phase,DateTimeOffset Expires,string? RemoteSdp);
    private readonly object gate=new();
    private readonly Dictionary<Guid,Call> calls=new();
    private bool Participant(Call call,Guid actor)=>call.Caller==actor||call.Callee==actor;
    private void Purge(){foreach(var id in calls.Where(x=>x.Value.Expires<=clock.GetUtcNow()).Select(x=>x.Key).ToArray())calls.Remove(id);}
    private View Project(Call call,Guid actor)=>new(call.Id,actor==call.Caller?call.Callee:call.Caller,actor==call.Callee,call.Kind,call.Phase,call.Expires,actor==call.Caller?call.Answer:call.Offer);
    public View? Active(Guid actor){lock(gate){Purge();var call=calls.Values.FirstOrDefault(x=>Participant(x,actor));return call is null?null:Project(call,actor);}}
    public View? Start(Guid caller,Guid callee,string kind)
    {
        if(caller==Guid.Empty||callee==Guid.Empty||caller==callee||kind is not ("audio" or "video"))return null;
        lock(gate){Purge();if(calls.Count>=500||calls.Values.Any(x=>Participant(x,caller)||Participant(x,callee)))return null;
            var call=new Call(Guid.NewGuid(),caller,callee,kind,"ringing",clock.GetUtcNow().AddSeconds(60));calls.Add(call.Id,call);return Project(call,caller);}
    }
    public bool Accept(Guid id,Guid actor)
    {
        lock(gate){Purge();if(!calls.TryGetValue(id,out var call)||call.Callee!=actor||call.Phase!="ringing")return false;
            calls[id]=call with {Phase="accepted",Expires=clock.GetUtcNow().AddHours(2)};return true;}
    }
    public bool Signal(Guid id,Guid actor,string type,string? sdp)
    {
        if(sdp is null||sdp.Length is <10 or >24000||!sdp.StartsWith("v=0",StringComparison.Ordinal)||sdp.Contains('\0'))return false;
        lock(gate){Purge();if(!calls.TryGetValue(id,out var call)||call.Phase!="accepted")return false;
            if(type=="offer"&&actor==call.Caller&&call.Offer is null){calls[id]=call with {Offer=sdp};return true;}
            if(type=="answer"&&actor==call.Callee&&call.Offer is not null&&call.Answer is null){calls[id]=call with {Answer=sdp};return true;}
            return false;}
    }
    public bool End(Guid id,Guid actor){lock(gate){Purge();return calls.TryGetValue(id,out var call)&&Participant(call,actor)&&calls.Remove(id);}}
}

[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/calls"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class AuditCallsController(AuditCallRegistry registry,SocialService social,IConfiguration config):ControllerBase
{
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    private bool Enabled=>config.GetValue<bool>("AuditCalls:Enabled");
    private async Task<bool> Contact(Guid actor,Guid peer,CancellationToken ct)
    {
        var a=actor.ToString();var b=peer.ToString();
        return ((FriendRequest[])await social.Friends(a,ct)).Any(x=>x.Status=="accepted"&&((x.Sender==a&&x.Recipient==b)||(x.Sender==b&&x.Recipient==a)));
    }
    public sealed record StartInput(Guid Peer,string Kind);
    public sealed record SignalInput(string Type,string Sdp);
    [HttpGet,SkipTool]
    public async Task<IActionResult> Active(CancellationToken ct)
    {
        if(Actor() is not Guid actor)return Forbid();
        var call=registry.Active(actor);
        if(call is not null&&(!Enabled||!await Contact(actor,call.Peer,ct))){registry.End(call.Id,actor);call=null;}
        return Ok(new {enabled=Enabled,call});
    }
    // Lightweight shell notification: never return SDP, TURN credentials or other contacts.
    [HttpGet("notice"),SkipTool]
    public async Task<IActionResult> Notice(CancellationToken ct)
    {
        if(Actor() is not Guid actor)return Forbid();
        var call=registry.Active(actor);
        if(call is not null&&(!Enabled||!await Contact(actor,call.Peer,ct))){registry.End(call.Id,actor);call=null;}
        return Ok(new {enabled=Enabled,call=call is null?null:new {call.Id,call.Peer,call.Incoming,call.Kind,call.Phase,call.Expires}});
    }
    [HttpPost,SkipTool,RequestSizeLimit(1024)]
    public async Task<IActionResult> Start(StartInput input,CancellationToken ct)
    {
        if(Actor() is not Guid actor)return Forbid();
        if(!Enabled)return NotFound();
        if(input.Peer==actor||input.Peer==Guid.Empty||input.Kind is not ("audio" or "video"))return BadRequest();
        if(!await Contact(actor,input.Peer,ct))return Forbid();
        return registry.Start(actor,input.Peer,input.Kind) is { } call?Ok(call):Conflict(new{error="Call unavailable or participant busy"});
    }
    [HttpPost("{id:guid}/accept"),SkipTool,RequestSizeLimit(1024)]
    public async Task<IActionResult> Accept(Guid id,CancellationToken ct)
    {
        if(Actor() is not Guid actor)return Forbid();
        if(!Enabled)return NotFound();
        var call=registry.Active(actor);
        if(call is null||call.Id!=id||!call.Incoming||!await Contact(actor,call.Peer,ct))return NotFound();
        return registry.Accept(id,actor)?NoContent():Conflict();
    }
    [HttpPost("{id:guid}/ice"),SkipTool,RequestSizeLimit(1024)]
    public async Task<IActionResult> Ice(Guid id,CancellationToken ct)
    {
        if(Actor() is not Guid actor)return Forbid();
        if(!Enabled)return NotFound();
        var call=registry.Active(actor);
        if(call is null||call.Id!=id||call.Phase!="accepted"||!await Contact(actor,call.Peer,ct))return NotFound();
        var settings=AuditTurn.Create(config,call,actor,DateTimeOffset.UtcNow);
        return settings is null?StatusCode(503,new{error="Call media transport unavailable"}):Ok(settings);
    }
    [HttpPost("{id:guid}/signal"),SkipTool,RequestSizeLimit(65536)]
    public async Task<IActionResult> Signal(Guid id,SignalInput input,CancellationToken ct)
    {
        if(Actor() is not Guid actor)return Forbid();
        if(!Enabled)return NotFound();
        var call=registry.Active(actor);
        if(call is null||call.Id!=id||!await Contact(actor,call.Peer,ct))return NotFound();
        return registry.Signal(id,actor,input.Type,input.Sdp)?NoContent():Conflict();
    }
    [HttpPost("{id:guid}/end"),SkipTool,RequestSizeLimit(1024)]
    public IActionResult End(Guid id)=>Actor() is Guid actor?(registry.End(id,actor)?NoContent():NotFound()):Forbid();
}
