using MysticEgo.Api.Orchestra.Development;
using MysticEgo.Api.Orchestra.Funding;
using Microsoft.AspNetCore.Authorization;
using MysticEgo.Api.Orchestra;
using MysticEgo.Avatar;
using MysticEgo.WorldAI;
using MysticEgo.Soul;
using MysticEgo.Distributed;
var builder=WebApplication.CreateBuilder(args);
builder.Host.UseWindowsService(o=>o.ServiceName="MysticEgo.Orchestra");
var studioTopology=StudioTopology.Read(builder.Configuration);
studioTopology.EnsureRunnable();
var options=Bootstrap.ConfigureNode(builder,NodeKind.Orchestra);
studioTopology.ValidateNode(options.NodeId);
builder.Services.AddSingleton(studioTopology);
builder.Services.AddSingleton<StudioRegistry>(sp=>new StudioRegistry(sp.GetRequiredService<NodeState>(),studioTopology,TimeProvider.System));
builder.Services.AddWorldAi();
builder.Services.AddWorldAiQueue();
builder.Services.AddControllers().AddApplicationPart(typeof(WorldAiController).Assembly);
builder.Services.AddHttpClient();
builder.Services.AddHttpClient(AuditCloud.Client, client=>{
    client.Timeout=TimeSpan.FromSeconds(25);
    client.MaxResponseContentBufferSize=AuditCloud.Limit;
}).ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false,UseCookies=false});
builder.Services.AddSingleton(sp=>AuditCloud.Configure(sp.GetRequiredService<NodeState>(),
    builder.Configuration,sp.GetRequiredService<IHttpClientFactory>()));
builder.Services.AddScoped<MysticEgo.Api.Orchestra.Controllers.CollectiveVoice>();
builder.Services.AddHttpClient("voice-transcription", client =>
{
    client.Timeout = TimeSpan.FromSeconds(100);
    client.MaxResponseContentBufferSize = 131072;
}).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
builder.Services.AddHttpClient("mysticego-timeweb",client=>{client.Timeout=TimeSpan.FromSeconds(15);client.MaxResponseContentBufferSize=4*1024*1024;}).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false });
builder.Services.AddSingleton<StationRegistry>();
builder.Services.AddSingleton<NativeDeploymentJobs>();
builder.Services.AddSingleton<INativeDeploymentPlanService,NativeDeploymentPlanService>();
builder.Services.AddHostedService(sp=>sp.GetRequiredService<NativeDeploymentJobs>());
builder.Services.AddSoul();
builder.Services.AddWorldSimulationHost(builder.Configuration);
builder.Services.AddScoped<SoulMirrorReader>();
builder.Services.AddSingleton(new WorldPresenceFeedReader(TimeProvider.System));
builder.Services.AddHostedService<MessengerDiscoveryWorker>();
builder.Services.AddSingleton<MiniSoulIdentity>();
builder.Services.AddAvatar(AvatarNode.Orchestra);
builder.Services.AddSocial();
builder.Services.AddSingleton(sp=>new MysticEgo.Api.Orchestra.Controllers.NearbyRooms(builder.Configuration,TimeProvider.System));
builder.Services.AddHostedService<MysticEgo.Api.Orchestra.Controllers.NearbyCleanup>();
builder.Services.AddSingleton(new MysticEgo.Api.Orchestra.Controllers.ParallelDimensions(TimeProvider.System));
builder.Services.AddSingleton(sp=>new MysticEgo.Api.Orchestra.Controllers.DimensionPersistence(sp.GetRequiredService<MysticEgo.Api.Orchestra.Controllers.ParallelDimensions>(),sp.GetRequiredService<NodeState>().Data,builder.Configuration.GetValue<bool>("ParallelDimensions:PersistenceEnabled")));
builder.Services.AddHostedService<MysticEgo.Api.Orchestra.Controllers.ParallelCleanup>();
builder.Services.AddSingleton(new MysticEgo.Api.Orchestra.Controllers.DimensionMediaHealth(TimeProvider.System));
builder.Services.AddHttpClient("dimension-media-admin",client=>{client.Timeout=TimeSpan.FromSeconds(5);client.MaxResponseContentBufferSize=2*1024*1024;})
    .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false});
builder.Services.AddHostedService<MysticEgo.Api.Orchestra.Controllers.DimensionMediaCleanup>();
builder.Services.AddSingleton<MysticEgo.Api.Orchestra.Controllers.PlayerPrivacyService>();
builder.Services.AddSingleton(sp=>new MysticEgo.Api.Orchestra.Funding.CreatorFundingPersistence(sp.GetRequiredService<NodeState>().Data));
builder.Services.AddSingleton(new MysticEgo.Api.Orchestra.Funding.CreatorOverlayRegistry(TimeProvider.System));
builder.Services.AddSingleton(sp=>new MysticEgo.Api.Orchestra.Controllers.StreamDirectory(sp.GetRequiredService<NodeState>(),TimeProvider.System));
builder.Services.AddSingleton(new MysticEgo.Api.Orchestra.Controllers.AuditCallRegistry(TimeProvider.System));
builder.Services.AddSingleton<MysticEgo.Api.Orchestra.Controllers.StickerStore>();
builder.Services.AddSingleton<ManagedNetwork>();
builder.Services.AddHttpClient(MysticEgo.Distributed.LiveDeviceBoundary.ClientName,client=>client.Timeout=TimeSpan.FromSeconds(3))
    .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
builder.Services.AddHttpClient("mysticego-live-workload",client=>client.Timeout=TimeSpan.FromSeconds(3))
    .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
builder.Services.AddSingleton<DevelopmentTeam>();
if(builder.Configuration.GetValue<bool>("IdentityOperations:Enabled"))
{
    if(!builder.Environment.IsDevelopment()||!BrowserMfaPilot.IsLocalOrigin(builder.Configuration["BrowserSession:Origin"])||
        !BrowserMfaPilot.IsLocalAuth(builder.Configuration["Node:AuthUrl"])||
        !Guid.TryParse(builder.Configuration["DevelopmentTeam:OwnerId"],out var operationsOwner)||operationsOwner==Guid.Empty)
        throw new InvalidOperationException("Identity operations requires explicit local Development owner");
    builder.Services.AddHttpClient(IdentityOperationsClient.HttpClientName,c=>c.Timeout=TimeSpan.FromSeconds(5))
        .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
    builder.Services.AddSingleton<IdentityOperationsClient>();
}
builder.Services.AddSingleton(sp=>new MysticEgo.Api.Orchestra.Funding.MerchantAssignmentStore(sp.GetRequiredService<NodeState>().Data));
builder.Services.AddSingleton(sp=>new MysticEgo.Api.Orchestra.Funding.PaymentVaultStorage(sp.GetRequiredService<NodeState>().Data));
builder.Services.AddSingleton(sp=>new MysticEgo.Api.Orchestra.Funding.PaymentOrderPersistence(sp.GetRequiredService<NodeState>().Data));
builder.Services.AddSingleton(sp=>new MysticEgo.Api.Orchestra.Funding.FundingPersistence(sp.GetRequiredService<NodeState>().Data));
builder.Services.AddSingleton<WorkspaceGitHubClient>();
builder.Services.AddSingleton<DevelopmentWorkspace>();
builder.Services.AddSingleton<WorkspaceThreads>();
builder.Services.AddSingleton<WorkspaceSyncSignal>();
builder.Services.AddScoped<WorkspaceMcpService>();
builder.Services.AddHostedService<WorkspaceSyncWorker>();
builder.Services.AddHostedService<GitHubWebhookRegistration>();
builder.Services.AddHttpClient("development-github",client=>{
    client.Timeout=TimeSpan.FromSeconds(12);
    client.MaxResponseContentBufferSize=4*1024*1024;
    client.DefaultRequestHeaders.UserAgent.ParseAdd("MysticEgo-Orchestra");
    client.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
}).ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
builder.Services.AddSingleton<ParentAuthorization>();
builder.Services.AddAuthorizationBuilder().AddPolicy("orchestra-executor", policy => policy
    .RequireAuthenticatedUser().RequireClaim("token_use", "device").RequireRole("agent")
    .RequireAssertion(context => context.Resource is HttpContext request &&
        Guid.TryParse(context.User.FindFirst("identity_id")?.Value, out var id) &&
        request.RequestServices.GetRequiredService<ManagedNetwork>().Find(id) is { Kind: "agent", Enabled: true }));
builder.Services.AddSingleton<ManagedDeployment>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<ManagedDeployment>());
builder.Services.AddSingleton<DatabaseMaintenance>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<DatabaseMaintenance>());
builder.Services.AddSingleton<RuntimeSelfTests>();
builder.Services.AddHostedService(sp=>sp.GetRequiredService<RuntimeSelfTests>());
builder.Services.AddSingleton<ServiceLoadMonitor>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<ServiceLoadMonitor>());
builder.Services.AddSingleton<CapacityMonitor>();
builder.Services.AddHostedService(sp=>sp.GetRequiredService<CapacityMonitor>());
builder.Services.AddSingleton<TimewebApiClient>();
builder.Services.AddSingleton<InfrastructureBilling>();
builder.Services.AddSingleton<ProviderDeploymentPolicy>();
builder.Services.AddSingleton<CapacityReserve>();
builder.Services.AddOrchestraProxy();
builder.Services.AddSingleton<GitHubPanel>();
builder.Services.AddHttpClient("panel-github",client=>{
    client.Timeout=TimeSpan.FromSeconds(8);
    client.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
    client.DefaultRequestHeaders.UserAgent.ParseAdd("MysticEgo-Orchestra");
}).ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false});
builder.Services.AddHttpClient("panel-model",client=>client.Timeout=TimeSpan.FromSeconds(55))
    .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false});
var labAuditStations = builder.Configuration.GetValue<bool>("Preview:AuditStations");
if (labAuditStations) PreviewAuditStation.Configure(builder, options);
var app=builder.Build();
Models.Autorization.Security.WebSecurityHeaders.UseMysticWebSecurity(app);
app.UsePanelSocialPreviews();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseNode(hub:false);
if (labAuditStations) PreviewAuditStation.Map(app);
// Direct Orchestra execution is legacy; strict parents must use the independently
// admitted Global/Local chain. No alternate direct hub in scoped mode.
if(!app.Configuration.GetValue<bool>("Managed:RequireScopedPeerAdmission"))
    app.MapHub<ClusterAgentHub>("/hub/agents",o=>o.CloseOnAuthenticationExpiration=true).RequireAuthorization("orchestra-executor");
// Высший уровень — строго для команды разработки. К обычным API другие роли не допускаются.
app.Use(async (context,next)=>
{
    var team = context.RequestServices.GetRequiredService<DevelopmentTeam>();
    var path = context.Request.Path;
    if (path.StartsWithSegments("/api/v1/managed") && !team.IsOwner(context.User) &&
        await team.IsMember(context.User, context.RequestAborted))
        context.Items[typeof(DevelopmentTeam)] = true;
    var teamRead = HttpMethods.IsGet(context.Request.Method) &&
        (path.Equals("/api/v1/overview", StringComparison.OrdinalIgnoreCase) ||
         path.Equals("/api/v1/deployment", StringComparison.OrdinalIgnoreCase) ||
         path.Equals("/api/v1/meta", StringComparison.OrdinalIgnoreCase)) &&
        await team.IsMember(context.User, context.RequestAborted);
    if (teamRead) context.User.AddIdentity(new System.Security.Claims.ClaimsIdentity(
        [new System.Security.Claims.Claim("permission", "node.read")]));
    if(path.StartsWithSegments("/api/v1") &&
       !context.Request.Path.StartsWithSegments("/api/v1/public") &&
       !(HttpMethods.IsPost(context.Request.Method) &&
         path.Equals("/api/v1/orchestra/update/release-webhook", StringComparison.OrdinalIgnoreCase)) &&
       !context.Request.Path.StartsWithSegments("/api/v1/collective") &&
       !context.Request.Path.StartsWithSegments("/api/v1/faq") &&
       !context.Request.Path.StartsWithSegments("/api/v1/avatars/account") &&
       !path.StartsWithSegments("/api/v1/audit/cloud") &&
       !context.Request.Path.StartsWithSegments("/api/v1/assistant/workbench") &&
       !context.Request.Path.StartsWithSegments("/api/v1/assistant/persona") &&
       !context.Request.Path.Equals("/api/v1/assistant/polish", StringComparison.OrdinalIgnoreCase) &&
       !context.Request.Path.Equals("/api/v1/ecosystem/capabilities", StringComparison.OrdinalIgnoreCase) &&
       !context.Request.Path.StartsWithSegments("/api/v1/managed") &&
       !context.Request.Path.Equals("/api/v1/stations/check-in",StringComparison.OrdinalIgnoreCase) &&
       !context.Request.Path.Equals("/api/v1/stations/capacity",StringComparison.OrdinalIgnoreCase) &&
       !context.Request.Path.Equals("/api/v1/setup/enroll",StringComparison.OrdinalIgnoreCase) &&
       !context.Request.Path.Equals("/api/v1/nodes/announce",StringComparison.OrdinalIgnoreCase) &&
       !team.IsOwner(context.User) && !teamRead)
    {context.Response.StatusCode=403;return;}
    await next(context);
});





app.MapGet("/metrics", (HttpContext request, ServerTelemetry telemetry) =>
    request.Connection.RemoteIpAddress is { } address && System.Net.IPAddress.IsLoopback(address) &&
    request.Request.Host.Host is "localhost" or "127.0.0.1" or "[::1]"
        ? Results.Text(telemetry.Prometheus(), "text/plain; version=0.0.4")
        : Results.NotFound()).AllowAnonymous();
app.MapGet("/api/v1/public/metrics-scrape", (HttpContext request, ServerTelemetry telemetry, NodeState state) =>
{
    var supplied = request.Request.Headers.Authorization.ToString();
    if (!supplied.StartsWith("Bearer ", StringComparison.Ordinal) || supplied.Length != 71)
        return Results.Unauthorized();
    var tokenPath = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(state.Options.DataPath))!, "monitoring-token");
    string token;
    try { token = File.ReadAllText(tokenPath).Trim(); }
    catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return Results.Unauthorized(); }
    if (token.Length != 64 || !System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
        System.Text.Encoding.UTF8.GetBytes(token), System.Text.Encoding.UTF8.GetBytes(supplied[7..])))
        return Results.Unauthorized();
    request.Response.Headers.CacheControl = "no-store";
    return Results.Text(telemetry.Prometheus(), "text/plain; version=0.0.4");
}).AllowAnonymous();
app.MapGet("/audit-portal/release-info.json", (IConfiguration configuration) =>
{
    var webRoot = configuration["Managed:AuditWebRoot"];
    var file = webRoot is null ? null : Path.Combine(webRoot, "release-info.json");
    return file is not null && File.Exists(file) ? Results.File(file, "application/json") : Results.NotFound();
}).AllowAnonymous();
app.MapGet("/audit-portal/{**route}", (IConfiguration configuration) =>
{
    var webRoot = configuration["Managed:AuditWebRoot"];
    var file = webRoot is null ? null : Path.Combine(webRoot, "index.html");
    return file is not null && File.Exists(file) ? Results.File(file, "text/html; charset=utf-8") : Results.NotFound();
}).AllowAnonymous();
app.MapControllers();
// Доступ к центру разработки ограничен правами system.developer / system.bypass.
if(File.Exists(Path.Combine(app.Environment.WebRootPath ?? "wwwroot", "index.html")))
    app.MapFallbackToFile("index.html");
app.Run();
