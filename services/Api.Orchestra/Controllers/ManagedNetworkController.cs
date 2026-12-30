using Models.Commands;
using System.Security.Claims;
using System.Net.Http.Headers;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Options;
using Models.Autorization.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Controllers;

[ApiController, Authorize(Policy = "operator"), Route("api/v1/managed")]
public sealed class ManagedNetworkController(ManagedNetwork network, ManagedDeployment deployment, NodeState state, ParentAuthorization peers, DevelopmentTeam team,ProviderDeploymentPolicy provider) : ControllerBase
{
    private Guid Actor() => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
    private string Login => User.Identity?.Name ?? "operator";
    private bool Owner => team.IsOwner(User);
    private bool TeamMember => HttpContext.Items.ContainsKey(typeof(DevelopmentTeam));
    private bool Developer => Owner || TeamMember;
    private bool MayManageAsDeveloper(Guid id) => Owner || TeamMember && network.Find(id)?.Kind == "global";

    [HttpGet("context")]
    public IActionResult Context() => Ok(new { rootId = network.RootId, rootName = state.Options.DisplayName,
        orchestraUrl = network.OrchestraUrl, authUrl = network.AuthUrl, developer = Developer, owner = Owner, actor = Actor(),
        lan = state.Options.AllowInsecureTestHttp });

    private bool CurrentViewer => LiveAccountBoundary.Decide(User, true, false) == LiveAccountBoundary.Decision.Validate &&
        Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) && actor != Guid.Empty;

    [HttpGet("topology"), RequireCurrentAccount, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ApiCapability("managed.topology.read", "Загрузить доступные узлы и связи между ними", "all")]
    public IActionResult Topology() => CurrentViewer ? Ok(network.Topology(Actor(), Developer)) : Unauthorized();

    [HttpGet("access/{id:guid}"), RequireCurrentAccount, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult Access(Guid id)
    {
        if (!CurrentViewer) return Unauthorized();
        var node = network.Find(id);
        return node is not null && network.CanRead(node, Actor(), Developer)
            ? Ok(new { canRead = true, canManage = network.CanManage(node, Actor(), MayManageAsDeveloper(node.Id)) }) : NotFound();
    }

    [HttpGet("applications")]
    public async Task<IActionResult> Applications(CancellationToken ct) => Ok(await network.Applications(Actor(), Developer, ct));

    [HttpPost("applications")]
    [ApiCapability("managed.application.create", "Подать заявку на Global своей организации", "audit", RequiresConfirmation = true)]
    public Task<IActionResult> Apply(ApplicationInput input, CancellationToken ct) =>
        Run(() => network.Apply(Actor(), Login, input.Name, input.Description, input.Address, input.Contact, input.Website, ct));

    [HttpPost("applications/{id:guid}/decision")]
    [ApiCapability("managed.application.review", "Принять решение по заявке Global", "orchestra", "system.bypass", RequiresConfirmation = true)]
    public Task<IActionResult> Decide(Guid id, DecisionInput input, CancellationToken ct) => Developer
        ? Run(() => network.Decide(id, input.Approved, input.Note, Login, ct))
        : Task.FromResult<IActionResult>(Forbid());

    [HttpPost("nodes")]
    [ApiCapability("managed.deployment.prepare", "Подготовить конфигурацию Global или Local", "management", RequiresConfirmation = true)]
    public async Task<IActionResult> Create(NewManagedNode input, CancellationToken ct)
    {
        var parent=await ResolveParent(ct);
        if(parent.Status!=LiveSessionResult.Active)return ParentDenied(parent);
        return await Run(() => network.Create(input, Actor(), Login, Owner, parent.Identity, Request.Headers.Authorization.ToString(), ct));
    }

    [HttpPost("home/connect"), ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public Task<IActionResult> Home(HomeInput input, CancellationToken ct) =>
        Run(() => network.AttachHome(Actor(), Login, input.Machine, ct));

    [HttpPost("club/assignment"), ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Assignment(CancellationToken ct)
    {
        var parent=await ResolveParent(ct);
        if(parent.Status!=LiveSessionResult.Active)return ParentDenied(parent);
        return parent is {Kind:"local",Identity:{ } local}
            ?await Run(() => network.IssueClub(local, Actor(), Login, Owner, ct)):Forbid();
    }

    [HttpPut("nodes/{id:guid}")]
    public Task<IActionResult> Edit(Guid id, ManagedNodeEdit input, CancellationToken ct) =>
        Run(() => network.Edit(id, input, Actor(), Login, MayManageAsDeveloper(id), ct));

    [HttpPut("nodes/{id:guid}/members/{member:guid}")]
    public Task<IActionResult> Member(Guid id, Guid member, MemberInput input, CancellationToken ct) =>
        Run(() => network.SetMember(id, member, input.Allowed, Actor(), Login, MayManageAsDeveloper(id), ct));

    [HttpGet("nodes/{id:guid}/profile"), RequireCurrentAccount, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Profile(Guid id,CancellationToken ct=default)
    {
        Response.Headers.CacheControl = "no-store";
        if (LiveAccountBoundary.Decide(User, true, false) != LiveAccountBoundary.Decision.Validate ||
            !Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) || actor == Guid.Empty)
            return Forbid();
        if (LiveAccountSession.TrustedEndpoint(state.Options.AuthUrl) is not { } endpoint) return StatusCode(503);
        using var client = HttpContext.RequestServices.GetRequiredService<IHttpClientFactory>()
            .CreateClient(LiveDeviceBoundary.ClientName);
        var parent = await peers.CheckRequiredAsync(Request.Headers, client, state.Options.AuthUrl, ct);
        if (parent.Status != LiveSessionResult.Active) return ParentDenied(parent);
        var auth = Request.Headers.Authorization;
        var live = await LiveAccountSession.CheckAsync(client, endpoint, auth.Count == 1 ? auth[0] : null, ct);
        if (live == LiveSessionResult.Unavailable) return StatusCode(503);
        if (live != LiveSessionResult.Active) return Unauthorized();
        var profile = await network.DownloadProfile(id, actor, MayManageAsDeveloper(id), parent, ct);
        if (profile is null) return NotFound();
        state.Log(Login, "deployment.profile.download", id.ToString(), true);
        return File(profile, "application/json", $"mysticego-{(parent.Identity is null ? "global" : "local")}-{id:N}.json");
    }

    [HttpGet("nodes/{id:guid}/deployment-target")]
    [ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
    public Task<IActionResult> DeploymentTarget(Guid id,CancellationToken ct)=>WithNode(id,node=>provider.Resolve(node,ct),ct);

    [HttpPost("nodes/{id:guid}/preflight")]
    [ApiCapability("managed.deployment.check", "Проверить SSH и Docker на выбранном целевом компьютере", "management")]
    public Task<IActionResult> Preflight(Guid id, SshTarget target, CancellationToken ct) => WithNode(id,
        node => deployment.Preflight(node, target, Developer, ct),ct);

    [HttpPost("nodes/{id:guid}/deploy")]
    [ApiCapability("managed.deployment.run", "Передать пакет и запустить узел", "management", RequiresConfirmation = true)]
    public Task<IActionResult> Deploy(Guid id, SshTarget target,CancellationToken ct) => WithNode(id,
        node => deployment.Enqueue(node, target, Developer, Login,ct),ct);

    [HttpGet("jobs")]
    public IActionResult Jobs() => Ok(deployment.Jobs().Where(x =>
        network.Find(x.NodeId) is { } node && network.CanManage(node, Actor(), MayManageAsDeveloper(node.Id))));

    private async Task<IActionResult> WithNode<T>(Guid id, Func<ManagedNode, Task<T>> action,CancellationToken ct)
    {
        var parent=await ResolveParent(ct);
        if(parent.Status!=LiveSessionResult.Active)return ParentDenied(parent);
        var nodes = network.Nodes();
        var node = nodes.FirstOrDefault(n => n.Id == id);
        return node is { Kind: "global", Enabled: true } && Developer && parent.Identity is null &&
            !Request.Headers.ContainsKey(ParentAuthorization.Header) && network.HasActiveRegistration(node, nodes)
            ? await Run(() => action(node)) : Forbid();
    }

    private async Task<IActionResult> Run<T>(Func<Task<T>> action)
    {
        try { return Ok(await action()); }
        catch (NodeApiException ex) { return StatusCode(ex.StatusCode, new { error = ex.Message }); }
        catch (ArgumentException ex) { return BadRequest(new { error = ex.Message }); }
        catch (HttpRequestException) { return StatusCode(502, new { error = "Не удалось выполнить запрос к Auth. Проверьте журналы сервера." }); }
    }

    private IActionResult ParentDenied(ParentAuthorization.Decision parent)
    {
        Response.Headers.CacheControl="no-store";
        return StatusCode(parent.Status==LiveSessionResult.Rejected?401:503);
    }

    private async Task<ParentAuthorization.Decision> ResolveParent(CancellationToken ct)
    {
        var config=HttpContext.RequestServices.GetRequiredService<IConfiguration>();
        if(config.GetValue<bool>("Managed:RequireLiveDeviceValidation")||config.GetValue<bool>("Managed:RequireScopedPeerAdmission"))
        {
            using var client=HttpContext.RequestServices.GetRequiredService<IHttpClientFactory>()
                .CreateClient(LiveDeviceBoundary.ClientName);
            var result=await peers.CheckRequiredAsync(Request.Headers,client,config["Node:AuthUrl"]??"",ct);
            if(result is {Status:LiveSessionResult.Active,Identity:{ } parent}&&
                network.Find(parent) is not {Enabled:true})
                return new(LiveSessionResult.Rejected,null,null);
            if(result is {Status:LiveSessionResult.Active,Identity:{ } known}&&network.Find(known)?.Kind!=result.Kind)
                return new(LiveSessionResult.Rejected,null,null);
            return result;
        }
        var principal=peers.Validate(Request.Headers[ParentAuthorization.Header].ToString());
        if (!Request.Headers.ContainsKey(ParentAuthorization.Header)) return new(LiveSessionResult.Active,null,null);
        if (principal is null || !Guid.TryParse(principal.FindFirstValue("identity_id"), out var id))
            return new(LiveSessionResult.Rejected,null,null);
        var kind = principal.IsInRole("global") ? "global" : "local";
        return network.OperationalNodes().Any(n => n.Id == id && n.Kind == kind && n.Enabled)
            ? new(LiveSessionResult.Active,id,kind) : new(LiveSessionResult.Rejected,null,null);
    }

    public sealed record ApplicationInput(string Name, string Description, string? Address = null, string? Contact = null, string? Website = null);
    public sealed record HomeInput(string Machine);
    public sealed record DecisionInput(bool Approved, string? Note);
    public sealed record MemberInput(bool Allowed);
}


[ApiController, Authorize(Policy = "node-peer"), Route("api/v1/managed/club/enroll")]
public sealed class ClubEnrollmentController(ManagedNetwork network) : ControllerBase
{
    [HttpPost, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [RequestSizeLimit(8192)]
    public async Task<IActionResult> Enroll(ClubJoin input, CancellationToken ct)
    {
        if (!User.IsInRole("local") || !Guid.TryParse(User.FindFirstValue("identity_id"), out var local)) return Forbid();
        var live=await LiveDeviceBoundary.CheckAsync(HttpContext,local,"local",ct);
        if(live!=LiveSessionResult.Active)return StatusCode(live==LiveSessionResult.Rejected?401:503);
        try { return Ok(await network.EnrollAgent(local, input, ct)); }
        catch (NodeApiException error) { return StatusCode(error.StatusCode, new { error = error.Message }); }
    }
}

[ApiController, Authorize(Policy = "node-peer"), Route("api/v1/managed/peers")]
public sealed class ManagedPeerController(ManagedNetwork network) : ControllerBase
{
    [HttpGet("{parent:guid}/{agent:guid}")]
    public async Task<IActionResult> Verify(Guid parent, Guid agent,CancellationToken ct=default)
    {
        var config=HttpContext.RequestServices.GetRequiredService<IConfiguration>();
        if(config.GetValue<bool>("Managed:RequireScopedPeerAdmission")||config.GetValue<bool>("Managed:RequireCertificateBoundWorkload"))
            return Forbid();
        if (!Guid.TryParse(User.FindFirstValue("identity_id"), out var device) || device != parent) return Forbid();
        var kind=User.IsInRole("local")?"local":User.IsInRole("global")?"global":"";
        var live=await LiveDeviceBoundary.CheckAsync(HttpContext,parent,kind,ct);
        if(live!=LiveSessionResult.Active)return StatusCode(live==LiveSessionResult.Rejected?401:503);
        return VerifyTopology(parent,agent,kind);
    }

    // Intentionally bypass the account/device bearer scheme: only a separately validated
    // service token, exact audience/scope and current topology may authorize this action.
    [HttpGet("scoped/{parent:guid}/{agent:guid}"), AllowAnonymous, SkipTool]
    [ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
    public async Task<IActionResult> VerifyScoped(Guid parent,Guid agent,[FromServices] IConfiguration config,
        [FromServices] IOptionsMonitor<JwtBearerOptions> bearer,CancellationToken ct=default)
    {
        if(!config.GetValue<bool>("Managed:EnableScopedPeerAdmission")&&
           !config.GetValue<bool>("Managed:RequireScopedPeerAdmission")&&
           !config.GetValue<bool>("Managed:RequireCertificateBoundWorkload"))return NotFound();
        Response.Headers.CacheControl="no-store";
        var header=Request.Headers.Authorization;
        if(header.Count!=1||!AuthenticationHeaderValue.TryParse(header[0],out var supplied)||
            !supplied.Scheme.Equals("Bearer",StringComparison.OrdinalIgnoreCase)||string.IsNullOrEmpty(supplied.Parameter))
            return Unauthorized();
        var trust=bearer.Get(JwtBearerDefaults.AuthenticationScheme).TokenValidationParameters;
        if(!config.GetValue<bool>("Authorization:Jwt:EnableKeyRing")||trust.IssuerSigningKeyResolver is null||
            string.IsNullOrWhiteSpace(trust.ValidIssuer))return StatusCode(503);
        var identity=WorkloadTrust.ValidateWithResolver(supplied.Parameter,trust.ValidIssuer,
            ScopedPeerAdmissionClient.Audience,ScopedPeerAdmissionClient.Scope,trust.IssuerSigningKeyResolver,allowCertificateBound:true);
        if(identity is null)return Unauthorized();
        if(identity!=parent)return StatusCode(403);
        if(!WorkloadCertificateBinding.Matches(supplied.Parameter,
            Request.IsHttps?HttpContext.Connection.ClientCertificate:null,
            config.GetValue<bool>("Managed:RequireCertificateBoundWorkload")))return Unauthorized();
        if(config.GetValue<bool>("Managed:RequireLiveWorkloadTrust")||
           config.GetValue<bool>("Managed:RequireScopedPeerAdmission")||
           config.GetValue<bool>("Managed:RequireCertificateBoundWorkload"))
        {
            Uri endpoint;
            try{endpoint=new Uri(LiveAccountSession.Endpoint(config["Node:AuthUrl"]??""),"/api/auth/workloads/validate-peer");}
            catch(InvalidOperationException){return StatusCode(503);}
            using var client=HttpContext.RequestServices.GetRequiredService<IHttpClientFactory>()
                .CreateClient("mysticego-live-workload");
            var result=await LiveAccountSession.CheckAsync(client,endpoint,header[0],ct);
            if(result!=LiveSessionResult.Active)
                return StatusCode(result==LiveSessionResult.Rejected?401:503);
        }
        // Current registered topology, not caller-provided roles, determines allowed relationships.
        return VerifyTopology(parent,agent);
    }

    private IActionResult VerifyTopology(Guid parent, Guid agent, string? expectedKind = null)
    {
        // Read a single topology snapshot and validate every enabled link, including the
        // intermediate Local for a Global caller. Never authorize a disabled site.
        var nodes=network.OperationalNodes();
        var owner=nodes.FirstOrDefault(x=>x.Id==parent);
        var target=nodes.FirstOrDefault(x=>x.Id==agent);
        if(owner is not {Enabled:true}||target is not {Enabled:true,Kind:"agent"}||
            expectedKind is not null && owner.Kind != expectedKind)
            return StatusCode(403);
        if(owner.Kind=="local")
        {
            var organization=nodes.FirstOrDefault(x=>x.Id==owner.ParentId);
            return target.ParentId==owner.Id&&organization is {Kind:"global",Enabled:true}
                ?NoContent():StatusCode(403);
        }
        if(owner.Kind=="global")
        {
            var site=nodes.FirstOrDefault(x=>x.Id==target.ParentId);
            return site is {Kind:"local",Enabled:true}&&site.ParentId==owner.Id
                ?NoContent():StatusCode(403);
        }
        return StatusCode(403);
    }

}

[ApiController, Authorize(Policy = "node-peer"), Route("api/v1/managed/configuration")]
public sealed class DeviceConfigurationController(ManagedNetwork network) : ControllerBase
{
    [HttpGet, ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Read(CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue("identity_id"), out var device)) return Forbid();
        var live=await LiveDeviceBoundary.CheckAsync(HttpContext,device,User.FindFirstValue("identity_kind")??"",ct);
        if(live!=LiveSessionResult.Active)return StatusCode(live==LiveSessionResult.Rejected?401:503);
        try { return Ok(await network.RefreshDevice(device, ct)); }
        catch (NodeApiException error) { return StatusCode(error.StatusCode, new { error = error.Message }); }
    }
}
