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
    public sealed record Avatar(Guid Id,string Name,double X,double Z,double Yaw,string Palette,Guid? SeatId=null,Guid? PersonalModelId=null,string? ModelCredit=null);
    public sealed record Message(Guid Id,Guid Sender,string Text,DateTimeOffset At);
    public sealed record Summary(Guid Id,string Name,bool Invitation,int Members,DateTimeOffset Expires,bool Permanent=false);
    public sealed record View(Guid Id,string Name,bool Owner,DateTimeOffset Expires,Avatar[] Members,Message[] Messages,bool Permanent=false,DimensionEnvironment? Environment=null,Guid MediaEpoch=default);
    public sealed record SharedModel(Guid Id,byte[] Bytes,string Credit);
    private sealed class Room(Guid id,Guid owner,string name,DateTimeOffset expires)
    {
        public Guid Id=id,Owner=owner; public string Name=name;public DateTimeOffset Expires=expires;
        public bool Permanent;
        public Guid MediaEpoch=Guid.NewGuid();
        public DimensionEnvironment Environment=DimensionEnvironment.Default();
        public Dictionary<Guid,SharedModel> Models=[];
        public Dictionary<Guid,DateTimeOffset> LastModel=[];
        public Dictionary<Guid,Avatar> Members=[];public Dictionary<Guid,Person> Invited=[];
        public List<Message> Messages=[];public Dictionary<Guid,DateTimeOffset> LastMessage=[],LastMove=[],LastInteraction=[];
    }
    private readonly object gate=new();private readonly Dictionary<Guid,Room> rooms=[];
    private void Prune(){foreach(var id in rooms.Where(x=>x.Value.Expires<=clock.GetUtcNow()).Select(x=>x.Key).ToArray())rooms.Remove(id);}
    private static Avatar Spawn(Person p,int i)=>new(p.Id,p.Name,(i%4-1.5)*1.8,(i/4-1)*1.8,0,"violet");
    public Summary[] List(Guid actor){lock(gate){Prune();return rooms.Values.Where(r=>r.Members.ContainsKey(actor)||r.Invited.ContainsKey(actor)).Select(r=>new Summary(r.Id,r.Name,r.Invited.ContainsKey(actor),r.Members.Count,r.Expires,r.Permanent)).ToArray();}}
    public Guid? Create(Person owner,string? title,Person[] invited,bool permanent=false){
        var name=title?.Trim()??"";
        if(owner.Id==Guid.Empty||name.Length is <1 or >80||name.Any(char.IsControl)||invited.Length is <1 or >7||
           invited.Any(x=>x.Id==Guid.Empty||x.Id==owner.Id)||invited.Select(x=>x.Id).Distinct().Count()!=invited.Length)return null;
        lock(gate){Prune();if(rooms.Count>=200||rooms.Values.Count(x=>x.Owner==owner.Id)>=5)return null;
            var id=Guid.NewGuid();var r=new Room(id,owner.Id,name,permanent?DateTimeOffset.MaxValue:clock.GetUtcNow().AddHours(12)){Permanent=permanent};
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
            if(!r.Members.Remove(target))return false;r.MediaEpoch=Guid.NewGuid();r.LastMessage.Remove(target);r.LastMove.Remove(target);r.LastInteraction.Remove(target);r.Models.Remove(target);r.LastModel.Remove(target);return true;}
    }
    public Guid? InvitationOwner(Guid id,Guid actor){lock(gate){Prune();return rooms.TryGetValue(id,out var r)&&r.Invited.ContainsKey(actor)?r.Owner:null;}}
    public bool Accept(Guid id,Guid actor){lock(gate){Prune();if(!rooms.TryGetValue(id,out var r)||!r.Invited.Remove(actor,out var p))return false;r.Members.Add(actor,Spawn(p,r.Members.Count));return true;}}
    public View? Read(Guid id,Guid actor){lock(gate){Prune();return rooms.TryGetValue(id,out var r)&&r.Members.ContainsKey(actor)?new(r.Id,r.Name,r.Owner==actor,r.Expires,r.Members.Values.ToArray(),r.Messages.ToArray(),r.Permanent,r.Environment.Copy(),r.MediaEpoch):null;}}
    public bool Leave(Guid id,Guid actor){lock(gate){Prune();if(!rooms.TryGetValue(id,out var r))return false;
        if(r.Owner==actor)return rooms.Remove(id);
        if(r.Invited.Remove(actor))return true;
        if(!r.Members.Remove(actor))return false;r.MediaEpoch=Guid.NewGuid();r.LastMessage.Remove(actor);r.LastMove.Remove(actor);r.LastInteraction.Remove(actor);r.Models.Remove(actor);r.LastModel.Remove(actor);return true;}}
    public bool Send(Guid id,Guid actor,string? text){
        var value=text?.Trim()??"";if(value.Length is <1 or >500||value.Any(char.IsControl))return false;
        lock(gate){Prune();var now=clock.GetUtcNow();if(!rooms.TryGetValue(id,out var r)||!r.Members.ContainsKey(actor)||r.LastMessage.TryGetValue(actor,out var last)&&now-last<TimeSpan.FromSeconds(1))return false;
            r.LastMessage[actor]=now;r.Messages.Add(new(Guid.NewGuid(),actor,value,now));if(r.Messages.Count>100)r.Messages.RemoveAt(0);return true;}
    }
    public bool Move(Guid id,Guid actor,double x,double z,double yaw,string palette){
        if(!double.IsFinite(x)||!double.IsFinite(z)||!double.IsFinite(yaw)||Math.Abs(x)>5||Math.Abs(z)>5||Math.Abs(yaw)>360||palette is not ("scout" or "violet" or "amber"))return false;
        lock(gate){Prune();var now=clock.GetUtcNow();if(!rooms.TryGetValue(id,out var r)||!r.Members.TryGetValue(actor,out var p)||p.SeatId is not null||r.LastMove.TryGetValue(actor,out var last)&&now-last<TimeSpan.FromMilliseconds(200))return false;
            r.LastMove[actor]=now;r.Members[actor]=p with {X=x,Z=z,Yaw=yaw,Palette=palette};return true;}
    }
    public bool EditEnvironment(Guid id,Guid actor,DimensionEnvironment input){
        if(input is null||!input.Valid()||input.Revision>=long.MaxValue-1)return false;
        lock(gate){
            Prune();if(!rooms.TryGetValue(id,out var r)||r.Owner!=actor||r.Environment.Revision!=input.Revision)return false;
            r.Environment=input.Copy() with {Revision=input.Revision+1};
            foreach(var member in r.Members.Values.Where(x=>x.SeatId is not null).ToArray())r.Members[member.Id]=member with {SeatId=null};
            return true;
        }
    }
    public bool Interact(Guid id,Guid actor,Guid objectId,string action,long revision){
        lock(gate){
            Prune();var now=clock.GetUtcNow();
            if(!rooms.TryGetValue(id,out var r)||!r.Members.TryGetValue(actor,out var p)||
               r.LastInteraction.TryGetValue(actor,out var last)&&now-last<TimeSpan.FromMilliseconds(500))return false;
            if(action=="stand"){
                if(p.SeatId is null||p.SeatId!=objectId)return false;
                r.Members[actor]=p with {SeatId=null};r.LastInteraction[actor]=now;return true;
            }
            if(r.Environment.Revision!=revision||p.SeatId is not null)return false;
            var item=r.Environment.Objects.FirstOrDefault(o=>o.Id==objectId);
            if(item is null||Math.Pow(item.X-p.X,2)+Math.Pow(item.Z-p.Z,2)>2.25)return false;
            if(action=="sit"&&item.Kind=="bench"){
                if(r.Members.Values.Any(m=>m.SeatId==item.Id))return false;
                r.Members[actor]=p with {X=item.X,Z=item.Z,Yaw=item.Yaw,SeatId=item.Id};
            }else if(action is ("activate" or "deactivate")&&item.Kind is ("lantern" or "crystal")){
                if(r.Environment.Revision>=long.MaxValue-1)return false;
                var active=action=="activate";
                if(item.Active==active)return false;
                r.Environment=r.Environment with {Revision=r.Environment.Revision+1,Objects=r.Environment.Objects.Select(o=>o.Id==item.Id?o with {Active=active}:o).ToArray()};
            }else return false;
            r.LastInteraction[actor]=now;return true;
        }
    }
    public bool ShareModel(Guid id,Guid actor,byte[] bytes){
        var credit=DimensionModelPolicy.Credit(bytes);if(credit is null)return false;
        lock(gate){
            Prune();var now=clock.GetUtcNow();
            if(!rooms.TryGetValue(id,out var r)||!r.Members.TryGetValue(actor,out var p)||
               r.LastModel.TryGetValue(actor,out var last)&&now-last<TimeSpan.FromSeconds(10))return false;
            var used=rooms.Values.Sum(room=>room.Models.Values.Sum(m=>(long)m.Bytes.Length));
            var old=r.Models.GetValueOrDefault(actor);
            if(used-(old?.Bytes.Length??0)+bytes.Length>DimensionModelPolicy.TotalBytes)return false;
            var model=new SharedModel(Guid.NewGuid(),bytes.ToArray(),credit);
            r.Models[actor]=model;r.LastModel[actor]=now;r.Members[actor]=p with {PersonalModelId=model.Id,ModelCredit=credit};return true;
        }
    }
    public bool RevokeModel(Guid id,Guid actor){
        lock(gate){Prune();if(!rooms.TryGetValue(id,out var r)||!r.Members.TryGetValue(actor,out var p))return false;
            r.Models.Remove(actor);r.Members[actor]=p with {PersonalModelId=null,ModelCredit=null};return true;}
    }
    public byte[]? ReadModel(Guid id,Guid actor,Guid modelId){
        lock(gate){Prune();if(!rooms.TryGetValue(id,out var r)||!r.Members.ContainsKey(actor))return null;
            return r.Models.Values.FirstOrDefault(m=>m.Id==modelId)?.Bytes.ToArray();}
    }
    public DimensionRecord? Export(Guid id){
        lock(gate){Prune();return rooms.TryGetValue(id,out var r)&&r.Permanent?new DimensionRecord{
            Id=r.Id,Owner=r.Owner,Name=r.Name,Members=r.Members.Values.Select(m=>m with {SeatId=null,PersonalModelId=null,ModelCredit=null}).ToArray(),Invited=r.Invited.Values.ToArray(),Messages=r.Messages.ToArray(),Environment=r.Environment.Copy()
        }:null;}
    }
    public void Restore(IEnumerable<DimensionRecord> records){
        // Build and validate replacement before changing any live state.
        var restored=new Dictionary<Guid,Room>();
        foreach(var x in records){
            if(!x.Valid()||!restored.TryAdd(x.Id,new Room(x.Id,x.Owner,x.Name,DateTimeOffset.MaxValue){Permanent=true,Environment=(x.Environment??DimensionEnvironment.Default()).Copy(),
                Members=x.Members.ToDictionary(m=>m.Id,m=>m with {SeatId=null,PersonalModelId=null,ModelCredit=null}),Invited=x.Invited.ToDictionary(m=>m.Id),Messages=x.Messages.ToList()}))
                throw new InvalidOperationException("Invalid stored dimension");
        }
        if(restored.Count>200||restored.Values.GroupBy(x=>x.Owner).Any(g=>g.Count()>5))throw new InvalidOperationException("Stored dimension capacity exceeded");
        lock(gate){
            Prune();
            if(rooms.Values.Any(r=>!r.Permanent&&restored.ContainsKey(r.Id)))throw new InvalidOperationException("Dimension identifier collision");
            foreach(var id in rooms.Where(x=>x.Value.Permanent).Select(x=>x.Key).ToArray())rooms.Remove(id);
            foreach(var pair in restored)rooms.Add(pair.Key,pair.Value);
        }
    }
    public string[] ActiveMediaRooms(){
        lock(gate){Prune();return rooms.Values.Select(r=>DimensionMedia.RoomName(r.Id,r.MediaEpoch)).ToArray();}
    }
    public void Sweep(){lock(gate)Prune();}
}
public sealed class ParallelCleanup(ParallelDimensions dimensions):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken){using var timer=new PeriodicTimer(TimeSpan.FromSeconds(30));while(await timer.WaitForNextTickAsync(stoppingToken))dimensions.Sweep();}
}
[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/dimensions"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class ParallelDimensionsController(ParallelDimensions rooms,DimensionPersistence persistence,SocialService social,PlayerPrivacyService privacy,IConfiguration config,DimensionMediaHealth mediaHealth):ControllerBase
{
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    private bool Enabled=>config.GetValue<bool>("ParallelDimensions:Enabled");
    public sealed record CreateInput(string Name,Guid[] Friends,bool Permanent=false);
    public sealed record TextInput(string Text);
    public sealed record PoseInput(double X,double Z,double Yaw,string Palette);
    public sealed record InviteInput(Guid Friend);
    public sealed record InteractionInput(Guid ObjectId,string Action,long Revision);
    public sealed record MediaInput(bool Consent,bool Camera,bool Screen);
    private async Task<ParallelDimensions.Person?> Person(Guid id,CancellationToken ct){
        var p=await social.FindProfile(id.ToString(),ct);return p is not null&&p.AccountId==id?new(id,p.GameNickname):null;
    }
    [HttpGet,SkipTool]public async Task<IActionResult> List(CancellationToken ct)=>Actor() is Guid id?Ok(new{enabled=Enabled,permanentAvailable=persistence.Enabled,sceneStudioAvailable=config.GetValue<bool>("ParallelDimensions:SceneStudioEnabled"),interactionsAvailable=config.GetValue<bool>("ParallelDimensions:InteractionsEnabled"),personalModelsAvailable=config.GetValue<bool>("ParallelDimensions:PersonalModelsEnabled"),mediaAvailable=Enabled&&mediaHealth.Ready&&config.GetValue<bool>("ParallelDimensions:Media:Enabled")&&config.GetValue<bool>("ParallelDimensions:Media:DedicatedServer"),rooms=Enabled?await persistence.Read(()=>rooms.List(id),ct):[]}):Forbid();
    [HttpPost,SkipTool,RequestSizeLimit(4096)]public async Task<IActionResult> Create(CreateInput input,CancellationToken ct){
        if(Actor() is not Guid id)return Forbid();if(!Enabled)return NotFound();
        if(input.Friends is not {Length:>=1 and <=7}||await Person(id,ct) is not { } owner)return BadRequest();
        var peers=new List<ParallelDimensions.Person>();
        foreach(var friend in input.Friends){if(!await privacy.Friends(id,friend,ct)||await Person(friend,ct) is not { } person)return Forbid();peers.Add(person);}
        if(input.Permanent&&!persistence.Enabled)return Conflict();
        var room=await persistence.Create(()=>rooms.Create(owner,input.Name,peers.ToArray(),input.Permanent),ct);
        return room is Guid created?Ok(new{id=created}):Conflict();
    }
    [HttpPost("{id:guid}/invite"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> Invite(Guid id,InviteInput input,CancellationToken ct){
        if(Actor() is not Guid actor)return Forbid();if(!Enabled)return NotFound();
        if(await persistence.Read(()=>rooms.Read(id,actor),ct) is not {Owner:true}||!await privacy.Friends(actor,input.Friend,ct)||await Person(input.Friend,ct) is not { } p)return NotFound();
        return await persistence.Change(id,()=>rooms.Invite(id,actor,p),ct)?NoContent():Conflict();
    }
    [HttpPost("{id:guid}/remove/{target:guid}"),SkipTool]public async Task<IActionResult> Remove(Guid id,Guid target,CancellationToken ct)
        =>Actor() is Guid actor?(Enabled&&await persistence.Change(id,()=>rooms.Remove(id,actor,target),ct)?NoContent():NotFound()):Forbid();
    // This endpoint is a disabled-by-default integration boundary, not a working conference UI.
    [HttpPost("{id:guid}/media"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> Media(Guid id,MediaInput input,CancellationToken ct){
        if(Actor() is not Guid actor)return Forbid();if(!Enabled||!config.GetValue<bool>("ParallelDimensions:Media:Enabled"))return NotFound();
        if(!input.Consent)return BadRequest();
        if(!mediaHealth.Ready||!config.GetValue<bool>("ParallelDimensions:Media:DedicatedServer"))return StatusCode(503);
        var owner=await persistence.Read(()=>rooms.OwnerForMember(id,actor),ct);
        if(owner is null||owner!=actor&&!await privacy.Friends(owner.Value,actor,ct))return NotFound();
        var admission=await persistence.Read(()=>rooms.Read(id,actor) is { } view?DimensionMedia.Issue(config,view,actor,DateTimeOffset.UtcNow,input.Camera,input.Screen):null,ct);
        return admission is null?StatusCode(503):Ok(admission);
    }
    [HttpPost("{id:guid}/accept"),SkipTool]public async Task<IActionResult> Accept(Guid id,CancellationToken ct){
        if(Actor() is not Guid actor)return Forbid();if(!Enabled)return NotFound();
        if(await persistence.Read(()=>rooms.InvitationOwner(id,actor),ct) is not Guid owner||!await privacy.Friends(owner,actor,ct))return NotFound();
        return await persistence.Change(id,()=>rooms.Accept(id,actor),ct)?NoContent():Conflict();
    }
    [HttpGet("{id:guid}"),SkipTool]public async Task<IActionResult> Read(Guid id,CancellationToken ct)=>Actor() is Guid actor?(Enabled&&await persistence.Read(()=>rooms.Read(id,actor),ct) is { } r?Ok(r):NotFound()):Forbid();
    [HttpPost("{id:guid}/leave"),SkipTool]public async Task<IActionResult> Leave(Guid id,CancellationToken ct)=>Actor() is Guid actor?(Enabled&&await persistence.Change(id,()=>rooms.Leave(id,actor),ct)?NoContent():NotFound()):Forbid();
    [HttpPost("{id:guid}/message"),SkipTool,RequestSizeLimit(4096)]public async Task<IActionResult> Send(Guid id,TextInput input,CancellationToken ct)=>Actor() is Guid actor?(Enabled&&await persistence.Change(id,()=>rooms.Send(id,actor,input.Text),ct)?NoContent():Conflict()):Forbid();
    [HttpPost("{id:guid}/environment"),SkipTool,RequestSizeLimit(8192)]public async Task<IActionResult> Environment(Guid id,DimensionEnvironment input,CancellationToken ct)
        =>Actor() is Guid actor?(Enabled&&config.GetValue<bool>("ParallelDimensions:SceneStudioEnabled")&&await persistence.Change(id,()=>rooms.EditEnvironment(id,actor,input),ct)?NoContent():Conflict()):Forbid();
    [HttpPost("{id:guid}/interact"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> Interact(Guid id,InteractionInput input,CancellationToken ct)
        =>Actor() is Guid actor?(Enabled&&config.GetValue<bool>("ParallelDimensions:InteractionsEnabled")&&await persistence.Change(id,()=>rooms.Interact(id,actor,input.ObjectId,input.Action,input.Revision),ct)?NoContent():Conflict()):Forbid();
    [HttpPost("{id:guid}/model"),SkipTool,RequestSizeLimit(DimensionModelPolicy.MaxBytes)]
    public async Task<IActionResult> ShareModel(Guid id,CancellationToken ct){
        if(Actor() is not Guid actor)return Forbid();
        if(!Enabled||!config.GetValue<bool>("ParallelDimensions:PersonalModelsEnabled"))return NotFound();
        if(Request.Headers["X-MysticEgo-Model-Consent"].ToString()!="yes"||Request.ContentType!="application/octet-stream"||
           Request.ContentLength is not (>0 and <=DimensionModelPolicy.MaxBytes))return BadRequest();
        if(await persistence.Read(()=>rooms.OwnerForMember(id,actor),ct) is null)return NotFound();
        var bytes=new byte[(int)Request.ContentLength.Value];
        try{await Request.Body.ReadExactlyAsync(bytes,ct);}catch(EndOfStreamException){return BadRequest();}
        return await persistence.Read(()=>rooms.ShareModel(id,actor,bytes),ct)?NoContent():Conflict(new{error="Model rejected: unsupported format/license, quota or cooldown."});
    }
    [HttpDelete("{id:guid}/model"),SkipTool]public async Task<IActionResult> RevokeModel(Guid id,CancellationToken ct)
        =>Actor() is Guid actor?(await persistence.Read(()=>rooms.RevokeModel(id,actor),ct)?NoContent():NotFound()):Forbid();
    [HttpGet("{id:guid}/model/{modelId:guid}"),SkipTool]public async Task<IActionResult> ReadModel(Guid id,Guid modelId,CancellationToken ct){
        if(Actor() is not Guid actor)return Forbid();
        if(!Enabled||!config.GetValue<bool>("ParallelDimensions:PersonalModelsEnabled"))return NotFound();
        var bytes=await persistence.Read(()=>rooms.ReadModel(id,actor,modelId),ct);
        if(bytes is null)return NotFound();
        Response.Headers["X-Content-Type-Options"]="nosniff";
        return File(bytes,"application/octet-stream");
    }
    [HttpPost("{id:guid}/pose"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> Pose(Guid id,PoseInput input,CancellationToken ct)=>Actor() is Guid actor?(Enabled&&await persistence.Change(id,()=>rooms.Move(id,actor,input.X,input.Z,input.Yaw,input.Palette),ct)?NoContent():Conflict()):Forbid();
}
