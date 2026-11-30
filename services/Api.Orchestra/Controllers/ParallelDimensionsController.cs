using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Commands;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

// Bounded single-process rooms. A scene is created and destroyed with its room.
public sealed class ParallelDimensions(TimeProvider clock)
{
    public sealed record Person(Guid Id,string Name);
    public sealed record Avatar(Guid Id,string Name,double X,double Z,double Yaw,string Palette);
    public sealed record Message(Guid Id,Guid Sender,string Text,DateTimeOffset At);
    public sealed record Summary(Guid Id,string Name,bool Invitation,int Members,DateTimeOffset Expires);
    public sealed record View(Guid Id,string Name,bool Owner,DateTimeOffset Expires,Avatar[] Members,Message[] Messages);
    private sealed class Room(Guid id,Guid owner,string name,DateTimeOffset expires)
    {
        public Guid Id=id,Owner=owner; public string Name=name;public DateTimeOffset Expires=expires;
        public Dictionary<Guid,Avatar> Members=[];public Dictionary<Guid,Person> Invited=[];
        public List<Message> Messages=[];public Dictionary<Guid,DateTimeOffset> LastMessage=[],LastMove=[];
    }
    private readonly object gate=new();private readonly Dictionary<Guid,Room> rooms=[];
    private void Prune(){foreach(var id in rooms.Where(x=>x.Value.Expires<=clock.GetUtcNow()).Select(x=>x.Key).ToArray())rooms.Remove(id);}
    private static Avatar Spawn(Person p,int i)=>new(p.Id,p.Name,(i%4-1.5)*1.8,(i/4-1)*1.8,0,"violet");
    public Summary[] List(Guid actor){lock(gate){Prune();return rooms.Values.Where(r=>r.Members.ContainsKey(actor)||r.Invited.ContainsKey(actor)).Select(r=>new Summary(r.Id,r.Name,r.Invited.ContainsKey(actor),r.Members.Count,r.Expires)).ToArray();}}
    public Guid? Create(Person owner,string? title,Person[] invited){
        var name=title?.Trim()??"";
        if(owner.Id==Guid.Empty||name.Length is <1 or >80||name.Any(char.IsControl)||invited.Length is <1 or >7||
           invited.Any(x=>x.Id==Guid.Empty||x.Id==owner.Id)||invited.Select(x=>x.Id).Distinct().Count()!=invited.Length)return null;
        lock(gate){Prune();if(rooms.Count>=200||rooms.Values.Count(x=>x.Owner==owner.Id)>=5)return null;
            var id=Guid.NewGuid();var r=new Room(id,owner.Id,name,clock.GetUtcNow().AddHours(12));
            r.Members.Add(owner.Id,Spawn(owner,0));foreach(var p in invited)r.Invited.Add(p.Id,p);rooms.Add(id,r);return id;}
    }
    public Guid? OwnerForMember(Guid id,Guid actor){lock(gate){Prune();return rooms.TryGetValue(id,out var r)&&r.Members.ContainsKey(actor)?r.Owner:null;}}
    public bool Invite(Guid id,Guid actor,Person person){
        if(person.Id==Guid.Empty||person.Id==actor)return false;
        lock(gate){Prune();if(!rooms.TryGetValue(id,out var r)||r.Owner!=actor||r.Members.ContainsKey(person.Id)||r.Invited.ContainsKey(person.Id)||r.Members.Count+r.Invited.Count>=8)return false;
            r.Invited.Add(person.Id,person);return true;}
    }
    public bool Remove(Guid id,Guid actor,Guid target){
        lock(gate){Prune();if(!rooms.TryGetValue(id,out var r)||r.Owner!=actor||target==actor)return false;
            if(r.Invited.Remove(target))return true;
            if(!r.Members.Remove(target))return false;r.LastMessage.Remove(target);r.LastMove.Remove(target);return true;}
    }
    public Guid? InvitationOwner(Guid id,Guid actor){lock(gate){Prune();return rooms.TryGetValue(id,out var r)&&r.Invited.ContainsKey(actor)?r.Owner:null;}}
    public bool Accept(Guid id,Guid actor){lock(gate){Prune();if(!rooms.TryGetValue(id,out var r)||!r.Invited.Remove(actor,out var p))return false;r.Members.Add(actor,Spawn(p,r.Members.Count));return true;}}
    public View? Read(Guid id,Guid actor){lock(gate){Prune();return rooms.TryGetValue(id,out var r)&&r.Members.ContainsKey(actor)?new(r.Id,r.Name,r.Owner==actor,r.Expires,r.Members.Values.ToArray(),r.Messages.ToArray()):null;}}
    public bool Leave(Guid id,Guid actor){lock(gate){Prune();if(!rooms.TryGetValue(id,out var r))return false;
        if(r.Owner==actor)return rooms.Remove(id);
        if(r.Invited.Remove(actor))return true;
        if(!r.Members.Remove(actor))return false;r.LastMessage.Remove(actor);r.LastMove.Remove(actor);return true;}}
    public bool Send(Guid id,Guid actor,string? text){
        var value=text?.Trim()??"";if(value.Length is <1 or >500||value.Any(char.IsControl))return false;
        lock(gate){Prune();var now=clock.GetUtcNow();if(!rooms.TryGetValue(id,out var r)||!r.Members.ContainsKey(actor)||r.LastMessage.TryGetValue(actor,out var last)&&now-last<TimeSpan.FromSeconds(1))return false;
            r.LastMessage[actor]=now;r.Messages.Add(new(Guid.NewGuid(),actor,value,now));if(r.Messages.Count>100)r.Messages.RemoveAt(0);return true;}
    }
    public bool Move(Guid id,Guid actor,double x,double z,double yaw,string palette){
        if(!double.IsFinite(x)||!double.IsFinite(z)||!double.IsFinite(yaw)||Math.Abs(x)>5||Math.Abs(z)>5||Math.Abs(yaw)>360||palette is not ("scout" or "violet" or "amber"))return false;
        lock(gate){Prune();var now=clock.GetUtcNow();if(!rooms.TryGetValue(id,out var r)||!r.Members.TryGetValue(actor,out var p)||r.LastMove.TryGetValue(actor,out var last)&&now-last<TimeSpan.FromMilliseconds(200))return false;
            r.LastMove[actor]=now;r.Members[actor]=p with {X=x,Z=z,Yaw=yaw,Palette=palette};return true;}
    }
    public void Sweep(){lock(gate)Prune();}
}
public sealed class ParallelCleanup(ParallelDimensions dimensions):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken){using var timer=new PeriodicTimer(TimeSpan.FromSeconds(30));while(await timer.WaitForNextTickAsync(stoppingToken))dimensions.Sweep();}
}
[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/dimensions"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class ParallelDimensionsController(ParallelDimensions rooms,SocialService social,PlayerPrivacyService privacy,IConfiguration config):ControllerBase
{
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    private bool Enabled=>config.GetValue<bool>("ParallelDimensions:Enabled");
    public sealed record CreateInput(string Name,Guid[] Friends);
    public sealed record TextInput(string Text);
    public sealed record PoseInput(double X,double Z,double Yaw,string Palette);
    public sealed record InviteInput(Guid Friend);
    public sealed record MediaInput(bool Consent,bool Camera,bool Screen);
    private async Task<ParallelDimensions.Person?> Person(Guid id,CancellationToken ct){
        var p=await social.FindProfile(id.ToString(),ct);return p is not null&&p.AccountId==id?new(id,p.GameNickname):null;
    }
    [HttpGet,SkipTool]public IActionResult List()=>Actor() is Guid id?Ok(new{enabled=Enabled,rooms=Enabled?rooms.List(id):[]}):Forbid();
    [HttpPost,SkipTool,RequestSizeLimit(4096)]public async Task<IActionResult> Create(CreateInput input,CancellationToken ct){
        if(Actor() is not Guid id)return Forbid();if(!Enabled)return NotFound();
        if(input.Friends is not {Length:>=1 and <=7}||await Person(id,ct) is not { } owner)return BadRequest();
        var peers=new List<ParallelDimensions.Person>();
        foreach(var friend in input.Friends){if(!await privacy.Friends(id,friend,ct)||await Person(friend,ct) is not { } person)return Forbid();peers.Add(person);}
        return rooms.Create(owner,input.Name,peers.ToArray()) is Guid room?Ok(new{id=room}):Conflict();
    }
    [HttpPost("{id:guid}/invite"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> Invite(Guid id,InviteInput input,CancellationToken ct){
        if(Actor() is not Guid actor)return Forbid();if(!Enabled)return NotFound();
        if(rooms.Read(id,actor) is not {Owner:true}||!await privacy.Friends(actor,input.Friend,ct)||await Person(input.Friend,ct) is not { } p)return NotFound();
        return rooms.Invite(id,actor,p)?NoContent():Conflict();
    }
    [HttpPost("{id:guid}/remove/{target:guid}"),SkipTool]public IActionResult Remove(Guid id,Guid target)
        =>Actor() is Guid actor?(Enabled&&rooms.Remove(id,actor,target)?NoContent():NotFound()):Forbid();
    // This endpoint is a disabled-by-default integration boundary, not a working conference UI.
    [HttpPost("{id:guid}/media"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> Media(Guid id,MediaInput input,CancellationToken ct){
        if(Actor() is not Guid actor)return Forbid();if(!Enabled||!config.GetValue<bool>("ParallelDimensions:Media:Enabled"))return NotFound();
        if(!input.Consent)return BadRequest();
        var owner=rooms.OwnerForMember(id,actor);
        if(owner is null||owner!=actor&&!await privacy.Friends(owner.Value,actor,ct))return NotFound();
        var view=rooms.Read(id,actor);if(view is null)return NotFound();
        var admission=DimensionMedia.Issue(config,view,actor,DateTimeOffset.UtcNow,input.Camera,input.Screen);
        return admission is null?StatusCode(503):Ok(admission);
    }
    [HttpPost("{id:guid}/accept"),SkipTool]public async Task<IActionResult> Accept(Guid id,CancellationToken ct){
        if(Actor() is not Guid actor)return Forbid();if(!Enabled)return NotFound();
        if(rooms.InvitationOwner(id,actor) is not Guid owner||!await privacy.Friends(owner,actor,ct))return NotFound();
        return rooms.Accept(id,actor)?NoContent():Conflict();
    }
    [HttpGet("{id:guid}"),SkipTool]public IActionResult Read(Guid id)=>Actor() is Guid actor?(Enabled&&rooms.Read(id,actor) is { } r?Ok(r):NotFound()):Forbid();
    [HttpPost("{id:guid}/leave"),SkipTool]public IActionResult Leave(Guid id)=>Actor() is Guid actor?(rooms.Leave(id,actor)?NoContent():NotFound()):Forbid();
    [HttpPost("{id:guid}/message"),SkipTool,RequestSizeLimit(4096)]public IActionResult Send(Guid id,TextInput input)=>Actor() is Guid actor?(Enabled&&rooms.Send(id,actor,input.Text)?NoContent():Conflict()):Forbid();
    [HttpPost("{id:guid}/pose"),SkipTool,RequestSizeLimit(1024)]public IActionResult Pose(Guid id,PoseInput input)=>Actor() is Guid actor?(Enabled&&rooms.Move(id,actor,input.X,input.Z,input.Yaw,input.Palette)?NoContent():Conflict()):Forbid();
}
