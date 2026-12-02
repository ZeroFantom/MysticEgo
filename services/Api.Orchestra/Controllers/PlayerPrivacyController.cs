using Models.Data;
using Models.Commands;
using MysticEgo.Distributed;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;
using System.Security.Claims;

namespace MysticEgo.Api.Orchestra.Controllers;

[Entity("mysticego.collective.player.privacy",1)]
public sealed class PlayerPrivacy
{
    [EntityKey] public Guid Id {get;set;}
    public bool FriendsCanView {get;set;}=true;
    public bool AllowRequests {get;set;}=true;
    public bool ShowDisplayName {get;set;}=false;
    public bool ShowProgress {get;set;}=true;
    public bool ShowTags {get;set;}=false;
    public List<ProfilePermission> Permissions {get;set;}=[];
    public List<PlayerTag> Tags {get;set;}=[];
}
public sealed record ProfilePermission(Guid Requester,string State,DateTimeOffset ExpiresAt,DateTimeOffset UpdatedAt);
public sealed record PlayerTag(Guid Author,string Text,bool Approved,DateTimeOffset UpdatedAt);
/// <summary>Хранит правила видимости профиля и последовательно применяет их изменения.</summary>
public sealed class PlayerPrivacyService(NodeState state, IServiceScopeFactory scopes)
{
    private readonly SemaphoreSlim gate=new(1,1);
    public Task<PlayerPrivacy?> Read(Guid owner,CancellationToken ct)=>state.Data.GetAsync<PlayerPrivacy>(owner,ct);
    public async Task<bool> Friends(Guid a,Guid b,CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        return await Friends(scope.ServiceProvider.GetRequiredService<SocialService>(), a, b, ct);
    }
    private static async Task<bool> Friends(SocialService social, Guid a, Guid b, CancellationToken ct)
    {
        var x=a.ToString();var y=b.ToString();
        return ((FriendRequest[])await social.Friends(x,ct)).Any(f=>f.Status=="accepted"&&((f.Sender==x&&f.Recipient==y)||(f.Sender==y&&f.Recipient==x)));
    }
    public static bool Granted(PlayerPrivacy p,Guid viewer,bool friend,DateTimeOffset now)
        =>p.Id==viewer||(friend&&p.FriendsCanView)||p.Permissions.Any(x=>x.Requester==viewer&&x.State=="approved"&&x.ExpiresAt>now);
    public async Task<PlayerPrivacy> Settings(Guid owner,CancellationToken ct)=>await Read(owner,ct)??new(){Id=owner};
    private async Task<bool> Change(Guid owner,Func<PlayerPrivacy,DateTimeOffset,bool> change,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try{
            var p=await Settings(owner,ct);var now=DateTimeOffset.UtcNow;
            // Retain recent denials/revocations to prevent immediate repeated requests.
            p.Permissions.RemoveAll(x=>x.ExpiresAt<=now&&x.UpdatedAt<now.AddDays(-1));
            if(!change(p,now))return false;
            await state.Data.PutAsync(p,ct);return true;
        }finally{gate.Release();}
    }
    public sealed record Options(bool FriendsCanView,bool AllowRequests,bool ShowDisplayName,bool ShowProgress,bool ShowTags);
    public Task<bool> Save(Guid owner,Options input,CancellationToken ct)=>Change(owner,(p,n)=>{
        p.FriendsCanView=input.FriendsCanView;p.AllowRequests=input.AllowRequests;p.ShowDisplayName=input.ShowDisplayName;
        p.ShowProgress=input.ShowProgress;p.ShowTags=input.ShowTags;return true;},ct);
    public async Task<bool> Request(Guid owner,Guid requester,CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var social = scope.ServiceProvider.GetRequiredService<SocialService>();
        if(owner==requester||owner==Guid.Empty||await social.FindProfile(owner.ToString(),ct) is not { } target||target.AccountId!=owner||
           await social.FindProfile(requester.ToString(),ct) is not { } source||source.AccountId!=requester)return false;
        var friend=await Friends(social,owner,requester,ct);
        if(!friend&&!target.Discoverable)return false;
        return await Change(owner,(p,n)=>{
            if(!p.AllowRequests||Granted(p,requester,friend,n))return false;
            var existing=p.Permissions.Find(x=>x.Requester==requester);
            if(existing is not null&&(existing.ExpiresAt>n||existing.UpdatedAt>n.AddMinutes(-10)))return false;
            if(existing is null&&p.Permissions.Count>=100)return false;
            p.Permissions.RemoveAll(x=>x.Requester==requester);
            p.Permissions.Add(new(requester,"pending",n.AddMinutes(5),n));return true;
        },ct);
    }
    public Task<bool> Decide(Guid owner,Guid requester,string action,CancellationToken ct)=>Change(owner,(p,n)=>{
        var r=p.Permissions.Find(x=>x.Requester==requester);
        if(r is null)return false;
        if(action is "approve" or "deny"){
            if(r.State!="pending"||r.ExpiresAt<=n)return false;
        }else if(action!="revoke"||r.State!="approved")return false;
        p.Permissions.Remove(r);
        p.Permissions.Add(new(requester,action=="approve"?"approved":"denied",action=="approve"?n.AddMinutes(15):n,n));return true;
    },ct);
    public async Task<bool> Suggest(Guid owner,Guid author,string? value,bool consent,CancellationToken ct)
    {
        var tag=value?.Trim()??"";
        if(!consent||owner==author||tag.Length is <1 or >60||tag.Any(char.IsControl)||!await Friends(owner,author,ct))return false;
        return await Change(owner,(p,n)=>{
            if(p.Tags.Count>=100&&!p.Tags.Any(x=>x.Author==author))return false;
            p.Tags.RemoveAll(x=>x.Author==author);p.Tags.Add(new(author,tag,false,n));return true;
        },ct);
    }
    public Task<bool> TagDecision(Guid owner,Guid author,string action,CancellationToken ct)=>Change(owner,(p,n)=>{
        var tag=p.Tags.Find(x=>x.Author==author);if(tag is null||action is not ("approve" or "remove"))return false;
        p.Tags.Remove(tag);if(action=="approve")p.Tags.Add(tag with {Approved=true});return true;
    },ct);
    public Task<bool> Withdraw(Guid owner,Guid author,CancellationToken ct)=>Change(owner,(p,n)=>p.Tags.RemoveAll(x=>x.Author==author)>0,ct);
}

[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/playerprivacy"),ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class PlayerPrivacyController(PlayerPrivacyService privacy):ControllerBase
{
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    public sealed record Decision(string Action);
    public sealed record Suggestion(string Text,bool Consent);
    [HttpGet,SkipTool] public async Task<IActionResult> Mine(CancellationToken ct)
    {
        if(Actor() is not Guid id)return Forbid();
        var p=await privacy.Settings(id,ct);var n=DateTimeOffset.UtcNow;
        return Ok(new {p.FriendsCanView,p.AllowRequests,p.ShowDisplayName,p.ShowProgress,p.ShowTags,
            permissions=p.Permissions.Where(x=>x.ExpiresAt>n),p.Tags});
    }
    [HttpGet("notice"),SkipTool] public async Task<IActionResult> Notice(CancellationToken ct)
    {
        if(Actor() is not Guid id)return Forbid();
        var p=await privacy.Settings(id,ct);var now=DateTimeOffset.UtcNow;
        return Ok(new {pending=p.Permissions.Count(x=>x.State=="pending"&&x.ExpiresAt>now)});
    }
    [HttpPut,SkipTool,RequestSizeLimit(4096)]public async Task<IActionResult> Save(PlayerPrivacyService.Options input,CancellationToken ct)
        =>Actor() is Guid id&&await privacy.Save(id,input,ct)?NoContent():Forbid();
    [HttpPost("request/{owner:guid}"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> RequestAccess(Guid owner,CancellationToken ct)
        =>Actor() is Guid id?(await privacy.Request(owner,id,ct)?NoContent():Conflict()):Forbid();
    [HttpPost("decision/{requester:guid}"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> Decide(Guid requester,Decision input,CancellationToken ct)
        =>Actor() is Guid id?(await privacy.Decide(id,requester,input.Action,ct)?NoContent():Conflict()):Forbid();
    [HttpPost("tags/{owner:guid}"),SkipTool,RequestSizeLimit(2048)]public async Task<IActionResult> Suggest(Guid owner,Suggestion input,CancellationToken ct)
        =>Actor() is Guid id?(await privacy.Suggest(owner,id,input.Text,input.Consent,ct)?NoContent():Conflict()):Forbid();
    [HttpPost("tagdecision/{author:guid}"),SkipTool,RequestSizeLimit(1024)]public async Task<IActionResult> TagDecision(Guid author,Decision input,CancellationToken ct)
        =>Actor() is Guid id?(await privacy.TagDecision(id,author,input.Action,ct)?NoContent():Conflict()):Forbid();
    [HttpDelete("tags/{owner:guid}"),SkipTool]public async Task<IActionResult> Withdraw(Guid owner,CancellationToken ct)
        =>Actor() is Guid id?(await privacy.Withdraw(owner,id,ct)?NoContent():NotFound()):Forbid();
}
