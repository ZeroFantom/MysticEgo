using System.Security.Claims;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Data;
using Models.Commands;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

[Entity("mysticego.collective.stream.announcement",1)]
public sealed class StreamAnnouncement
{
    [EntityKey] public Guid Id {get;set;}
    public string Provider {get;set;}="";
    public string Channel {get;set;}="";
    public string Title {get;set;}="";
    public DateTimeOffset UpdatedAt {get;set;}
    public DateTimeOffset ExpiresAt {get;set;}
    public bool Published {get;set;}
    public bool ModerationBlocked {get;set;}
}

/// <summary>Manual, expiring opt-in announcements, not verified live streams or verified channel ownership.</summary>
public sealed class StreamDirectory(NodeState state,TimeProvider clock)
{
    private readonly SemaphoreSlim gate=new(1,1);
    public sealed record Input(string Provider,string Channel,string Title,bool Consent);
    public sealed record Card(string Provider,string Channel,string Title,string Url,DateTimeOffset UpdatedAt,DateTimeOffset ExpiresAt);
    public sealed record Own(Card? Announcement,bool Published,bool ModerationBlocked);
    public static string? ChannelUrl(string? provider,string? channel)
    {
        if(channel is null||channel.Length>100)return null;
        if(provider=="twitch"&&Regex.IsMatch(channel,@"\A[a-zA-Z0-9_]{1,25}\z",RegexOptions.CultureInvariant))
            return "https://www.twitch.tv/"+channel.ToLowerInvariant();
        if(provider=="youtube"&&Regex.IsMatch(channel,@"\AUC[a-zA-Z0-9_-]{22}\z",RegexOptions.CultureInvariant))
            return "https://www.youtube.com/channel/"+channel+"/live";
        return null;
    }
    private bool Active(StreamAnnouncement item)=>item.Published&&!item.ModerationBlocked&&item.ExpiresAt>clock.GetUtcNow();
    private static Card? Project(StreamAnnouncement item)=>ChannelUrl(item.Provider,item.Channel) is string url?
        new(item.Provider,item.Channel,item.Title,url,item.UpdatedAt,item.ExpiresAt):null;
    public async Task<Card[]> List(CancellationToken ct)
    {
        var rows=await state.Data.ListAsync<StreamAnnouncement>(1000,ct);
        return rows.Where(Active).OrderByDescending(x=>x.UpdatedAt).Select(Project).OfType<Card>().Take(100).ToArray();
    }
    public async Task<Own> Read(Guid actor,CancellationToken ct)
    {
        var item=await state.Data.GetAsync<StreamAnnouncement>(actor,ct);
        return item is null?new(null,false,false):new(Project(item),Active(item),item.ModerationBlocked);
    }
    public async Task<Own> Publish(Guid actor,Input input,CancellationToken ct)
    {
        var title=input.Title?.Trim()??"";
        if(!input.Consent||actor==Guid.Empty||ChannelUrl(input.Provider,input.Channel) is null||
           title.Length is <2 or >120||title.Any(char.IsControl))throw new ArgumentException("Invalid announcement");
        await gate.WaitAsync(ct);
        try{
            var item=await state.Data.GetAsync<StreamAnnouncement>(actor,ct);
            if(item?.ModerationBlocked==true)throw new InvalidOperationException("Publication blocked");
            if(item is null){
                if((await state.Data.ListAsync<StreamAnnouncement>(1000,ct)).Count>=1000)
                    throw new InvalidOperationException("Directory capacity reached");
                item=new(){Id=actor};
            }
            var now=clock.GetUtcNow();
            item.Provider=input.Provider;item.Channel=input.Provider=="twitch"?input.Channel.ToLowerInvariant():input.Channel;
            item.Title=title;item.UpdatedAt=now;item.ExpiresAt=now.AddHours(6);item.Published=true;
            await state.Data.PutAsync(item,ct);
            state.Log(actor.ToString("D"),"stream.announce",actor.ToString("D"),true,item.Provider);
            return new(Project(item),true,false);
        }finally{gate.Release();}
    }
    public async Task Unpublish(Guid actor,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try{
            var item=await state.Data.GetAsync<StreamAnnouncement>(actor,ct);
            if(item is null||!item.Published)return;
            item.Published=false;item.UpdatedAt=clock.GetUtcNow();
            await state.Data.PutAsync(item,ct);
            state.Log(actor.ToString("D"),"stream.unpublish",actor.ToString("D"),true);
        }finally{gate.Release();}
    }
    public async Task<object[]> ModerationList(CancellationToken ct)
        =>(await state.Data.ListAsync<StreamAnnouncement>(1000,ct)).OrderByDescending(x=>x.UpdatedAt)
            .Select(x=>(object)new {accountId=x.Id,announcement=Project(x),published=Active(x),x.ModerationBlocked}).ToArray();
    // Moderation is installation-scoped. This does not ban the global account.
    public async Task<bool> Moderate(Guid actor,Guid target,bool block,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try{
            var item=await state.Data.GetAsync<StreamAnnouncement>(target,ct);
            if(item is null)return false;
            item.ModerationBlocked=block;item.Published=false;item.UpdatedAt=clock.GetUtcNow();
            await state.Data.PutAsync(item,ct);
            state.Log(actor.ToString("D"),block?"stream.block":"stream.unblock",target.ToString("D"),true);
            return true;
        }finally{gate.Release();}
    }
}

[ApiController,Authorize(Policy="operator"),Route("api/v1/collective/streams")]
[ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class StreamDirectoryController(StreamDirectory directory,DevelopmentTeam team,IConfiguration config):ControllerBase
{
    private Guid? Actor()=>User.Identity?.IsAuthenticated==true&&!User.HasClaim("token_use","device")&&
        Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var id)&&id!=Guid.Empty?id:null;
    [HttpGet,SkipTool]public async Task<IActionResult> List(CancellationToken ct)=>Actor() is null?Forbid():Ok(await directory.List(ct));
    [HttpGet("mine"),SkipTool]public async Task<IActionResult> Mine(CancellationToken ct)=>Actor() is Guid id?Ok(await directory.Read(id,ct)):Forbid();
    [HttpPut("mine"),SkipTool,RequestSizeLimit(4096)]
    public async Task<IActionResult> Publish(StreamDirectory.Input input,CancellationToken ct)
    {
        if(Actor() is not Guid id)return Forbid();
        try{return Ok(await directory.Publish(id,input,ct));}
        catch(ArgumentException){return BadRequest(new{error="Invalid provider, channel or title"});}
        catch(InvalidOperationException){return Conflict(new{error="Publication blocked or directory capacity reached"});}
    }
    [HttpPost("mine/unpublish"),SkipTool,RequestSizeLimit(1024)]
    public async Task<IActionResult> Unpublish(CancellationToken ct)
    {
        if(Actor() is not Guid id)return Forbid();
        await directory.Unpublish(id,ct);return NoContent();
    }
    private bool IsOwner(Guid id)=>team.IsOwner(User)&&Guid.TryParse(config["DevelopmentTeam:OwnerId"],out var owner)&&owner==id;
    [HttpGet("moderation"),SkipTool]
    public async Task<IActionResult> Moderation(CancellationToken ct)=>Actor() is Guid id&&IsOwner(id)?Ok(await directory.ModerationList(ct)):Forbid();
    public sealed record ModerationInput(bool Block);
    [HttpPost("moderation/{target:guid}"),SkipTool,RequestSizeLimit(1024)]
    public async Task<IActionResult> Moderate(Guid target,ModerationInput input,CancellationToken ct)
    {
        if(Actor() is not Guid id||!IsOwner(id))return Forbid();
        return await directory.Moderate(id,target,input.Block,ct)?NoContent():NotFound();
    }
}
