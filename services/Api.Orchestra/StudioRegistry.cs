using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Models.Data;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra;

[Entity("mysticego.orchestra.studio.registration",1)]
public sealed class StudioRegistration
{
    [EntityKey] public Guid Id {get;set;}
    public Guid LocalStudioId {get;set;}
    public Guid LocalPrimaryId {get;set;}
    public Guid RemoteStudioId {get;set;}
    public Guid RemoteInstanceId {get;set;}
    public string Kind {get;set;}="";
    public string Name {get;set;}="";
    public string PublicKey {get;set;}="";
    public string Fingerprint {get;set;}="";
    public string Challenge {get;set;}="";
    public string Status {get;set;}="pending";
    public DateTimeOffset ExpiresAt {get;set;}
    public DateTimeOffset UpdatedAt {get;set;}
    public Guid OwnerId {get;set;}
}

/// <summary>Persistent owner-managed inventory and offline proof of possession.
/// Key verification is not cluster enrollment, peer authorization or a write lease.
/// No remote endpoint is contacted; no credentials or operational grants are issued.</summary>
public sealed class StudioRegistry(NodeState state,StudioTopology topology,TimeProvider clock)
{
    private readonly SemaphoreSlim gate=new(1,1);
    public sealed record CreateInput(string Kind,Guid StudioId,Guid InstanceId,string Name,string PublicKey);
    public sealed record Entry(Guid Id,Guid StudioId,Guid InstanceId,string Kind,string Name,string Fingerprint,
        string Status,string? Challenge,DateTimeOffset ExpiresAt,DateTimeOffset UpdatedAt);
    public sealed record View(bool Configured,Entry[] Entries);
    public bool Configured=>topology.Configured&&topology.Role=="primary";
    public static bool ValidTarget(StudioTopology local,string kind,Guid studio,Guid instance)
    {
        if(!local.Configured||local.Role!="primary"||studio==Guid.Empty||instance==Guid.Empty||
           studio==instance||instance==local.InstanceId||instance==local.StudioId||studio==local.InstanceId)return false;
        return kind switch {"replica"=>studio==local.StudioId,"peer"=>studio!=local.StudioId,_=>false};
    }
    public static string KeyFingerprint(string publicKey)
    {
        if(string.IsNullOrWhiteSpace(publicKey)||publicKey.Length>2048)throw new ArgumentException("Invalid RSA public key");
        try {
            var bytes=Convert.FromBase64String(publicKey);
            using var rsa=RSA.Create();
            rsa.ImportSubjectPublicKeyInfo(bytes,out var consumed);
            if(consumed!=bytes.Length||rsa.KeySize is <2048 or >4096)throw new ArgumentException("Invalid RSA public key");
            return Convert.ToHexString(SHA256.HashData(rsa.ExportSubjectPublicKeyInfo())).ToLowerInvariant();
        } catch(Exception ex) when(ex is FormatException or CryptographicException)
        {throw new ArgumentException("Invalid RSA public key");}
    }
    public static string BuildChallenge(StudioTopology local,CreateInput input,Guid registrationId,string fingerprint,DateTimeOffset expires,string nonce)
        => $"MysticEgo.StudioRegistration.v1\n{local.StudioId:D}\n{local.PrimaryInstanceId:D}\n{registrationId:D}\n{input.Kind}\n{input.StudioId:D}\n{input.InstanceId:D}\n{fingerprint}\n{expires.ToUnixTimeSeconds()}\n{nonce}";
    public static bool VerifyProof(string publicKey,string challenge,string signature)
    {
        if(string.IsNullOrWhiteSpace(signature)||signature.Length>1024)return false;
        try {
            KeyFingerprint(publicKey);
            using var rsa=RSA.Create();
            rsa.ImportSubjectPublicKeyInfo(Convert.FromBase64String(publicKey),out _);
            return rsa.VerifyData(Encoding.UTF8.GetBytes(challenge),Convert.FromBase64String(signature),
                HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
        } catch(Exception ex) when(ex is FormatException or CryptographicException or ArgumentException){return false;}
    }
    private Entry Project(StudioRegistration item)
    {
        var status=item.Status=="pending"&&item.ExpiresAt<=clock.GetUtcNow()?"expired":item.Status;
        return new(item.Id,item.RemoteStudioId,item.RemoteInstanceId,item.Kind,item.Name,item.Fingerprint,status,
            status=="pending"?item.Challenge:null,item.ExpiresAt,item.UpdatedAt);
    }
    private async Task<StudioRegistration[]> All(CancellationToken ct)=>
        (await state.Data.ListAsync<StudioRegistration>(501,ct)).ToArray();
    private bool Belongs(StudioRegistration item)=>item.LocalStudioId==topology.StudioId&&item.LocalPrimaryId==topology.PrimaryInstanceId;
    public async Task<View> List(CancellationToken ct)
    {
        if(!Configured)return new(false,[]);
        return new(true,(await All(ct)).Where(Belongs).OrderByDescending(x=>x.UpdatedAt).Select(Project).ToArray());
    }
    public async Task<Entry> Create(CreateInput input,Guid actor,CancellationToken ct)
    {
        if(!ValidTarget(topology,input.Kind,input.StudioId,input.InstanceId)||string.IsNullOrWhiteSpace(input.Name)||
           input.Name.Length>100||input.Name.Any(char.IsControl))throw new ArgumentException("Invalid studio registration");
        var fingerprint=KeyFingerprint(input.PublicKey);
        await gate.WaitAsync(ct);
        try {
            var all=await All(ct);
            if(all.Length>=500)throw new InvalidOperationException("Registry capacity reached");
            if(all.Any(x=>x.RemoteInstanceId==input.InstanceId||x.Fingerprint==fingerprint||
                (input.Kind=="peer"&&x.Kind=="peer"&&x.RemoteStudioId==input.StudioId)))
                throw new InvalidOperationException("Identity already recorded; do not reuse revoked identities");
            var id=Guid.NewGuid();var now=clock.GetUtcNow();var expires=now.AddMinutes(15);
            var item=new StudioRegistration {Id=id,LocalStudioId=topology.StudioId!.Value,LocalPrimaryId=topology.PrimaryInstanceId!.Value,
                RemoteStudioId=input.StudioId,RemoteInstanceId=input.InstanceId,Kind=input.Kind,Name=input.Name.Trim(),
                PublicKey=input.PublicKey,Fingerprint=fingerprint,OwnerId=actor,ExpiresAt=expires,UpdatedAt=now,
                Challenge=BuildChallenge(topology,input,id,fingerprint,expires,Convert.ToHexString(RandomNumberGenerator.GetBytes(32)))};
            await state.Data.PutAsync(item,ct);
            state.Log(actor.ToString("D"),"studio.registration.create",id.ToString("D"),true,input.Kind);
            return Project(item);
        } finally {gate.Release();}
    }
    public async Task<Entry> Renew(Guid id,Guid actor,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try {
            var item=await state.Data.GetAsync<StudioRegistration>(id,ct);
            if(!Configured||item is null||!Belongs(item)||item.OwnerId!=actor)throw new KeyNotFoundException();
            if(item.Status!="pending")throw new InvalidOperationException("Only pending registrations can be renewed");
            var now=clock.GetUtcNow();item.ExpiresAt=now.AddMinutes(15);item.UpdatedAt=now;
            var input=new CreateInput(item.Kind,item.RemoteStudioId,item.RemoteInstanceId,item.Name,item.PublicKey);
            item.Challenge=BuildChallenge(topology,input,id,item.Fingerprint,item.ExpiresAt,Convert.ToHexString(RandomNumberGenerator.GetBytes(32)));
            await state.Data.PutAsync(item,ct);
            state.Log(actor.ToString("D"),"studio.registration.renew",id.ToString("D"),true,item.Kind);
            return Project(item);
        } finally {gate.Release();}
    }
    public async Task<Entry> Prove(Guid id,Guid actor,string signature,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try {
            var item=await state.Data.GetAsync<StudioRegistration>(id,ct);
            if(!Configured||item is null||!Belongs(item)||item.OwnerId!=actor)throw new KeyNotFoundException();
            if(item.Status!="pending"||item.ExpiresAt<=clock.GetUtcNow())throw new InvalidOperationException("Registration is not pending");
            if(!VerifyProof(item.PublicKey,item.Challenge,signature))throw new ArgumentException("Invalid key proof");
            item.Status="key-verified";item.Challenge="";item.UpdatedAt=clock.GetUtcNow();
            await state.Data.PutAsync(item,ct);
            state.Log(actor.ToString("D"),"studio.registration.key-verified",id.ToString("D"),true,item.Kind);
            return Project(item);
        } finally {gate.Release();}
    }
    public async Task<Entry> Revoke(Guid id,Guid actor,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try {
            var item=await state.Data.GetAsync<StudioRegistration>(id,ct);
            if(!Configured||item is null||!Belongs(item))throw new KeyNotFoundException();
            if(item.Status=="revoked")return Project(item);
            item.Status="revoked";item.Challenge="";item.UpdatedAt=clock.GetUtcNow();
            await state.Data.PutAsync(item,ct);
            state.Log(actor.ToString("D"),"studio.registration.revoke",id.ToString("D"),true,item.Kind);
            return Project(item);
        } finally {gate.Release();}
    }
}

[ApiController,Authorize(Policy="operator"),Route("api/v1/orchestra/studio-registry")]
[ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class StudioRegistryController(StudioRegistry registry,DevelopmentTeam team,IConfiguration config):ControllerBase
{
    private Guid? Owner()=>team.IsOwner(User)&&Guid.TryParse(config["DevelopmentTeam:OwnerId"],out var id)&&id!=Guid.Empty&&
        Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier),out var actor)&&actor==id?id:null;
    public sealed record ProofInput(string Signature);
    [HttpGet]public async Task<IActionResult> List(CancellationToken ct)
        =>Owner() is null?Forbid():Ok(await registry.List(ct));
    [HttpPost,RequestSizeLimit(8192)]
    public async Task<IActionResult> Create(StudioRegistry.CreateInput input,CancellationToken ct)
        =>Owner() is Guid actor?await Run(()=>registry.Create(input,actor,ct)):Forbid();
    [HttpPost("{id:guid}/proof"),RequestSizeLimit(4096)]
    public async Task<IActionResult> Proof(Guid id,ProofInput input,CancellationToken ct)
        =>Owner() is Guid actor?await Run(()=>registry.Prove(id,actor,input.Signature,ct)):Forbid();
    [HttpPost("{id:guid}/renew"),RequestSizeLimit(1024)]
    public async Task<IActionResult> Renew(Guid id,CancellationToken ct)
        =>Owner() is Guid actor?await Run(()=>registry.Renew(id,actor,ct)):Forbid();
    [HttpPost("{id:guid}/revoke"),RequestSizeLimit(1024)]
    public async Task<IActionResult> Revoke(Guid id,CancellationToken ct)
        =>Owner() is Guid actor?await Run(()=>registry.Revoke(id,actor,ct)):Forbid();
    private async Task<IActionResult> Run(Func<Task<StudioRegistry.Entry>> action)
    {
        try{return Ok(await action());}
        catch(ArgumentException){return BadRequest(new{error="Invalid registration or key proof"});}
        catch(KeyNotFoundException){return NotFound();}
        catch(InvalidOperationException){return Conflict(new{error="Registration state or identity conflict"});}
    }
}
