using MysticEgo.Avatar;
using MysticEgo.Distributed;
using Models.Commands.Scanner;
using Models.Commands.SignalR.Clients;
// Explicit local installer operation, before starting any web host or background worker.
if(args.Length==2&&args[0] is "--initialize-execution-ledger" or "--validate-execution-ledger")
{
    if(!Path.IsPathFullyQualified(args[1]))
        throw new ArgumentException("Execution ledger requires an absolute path.");
    if(args[0]=="--initialize-execution-ledger")SqliteExecutionReplayLedger.InitializeNew(args[1]);
    _=new SqliteExecutionReplayLedger(args[1]);
    Console.WriteLine("MYSTICEGO_EXECUTION_LEDGER_V1_OK");
    return;
}
var builder=WebApplication.CreateBuilder(args);
builder.Host.UseWindowsService(options=>options.ServiceName="MysticEgo.Agent");
var node=Bootstrap.ConfigureNode(builder,NodeKind.Agent);
builder.Services.AddSingleton<ICapabilityScanner,CapabilityScanner>();
builder.Services.AddCommandClientRuntime(o=>{o.ClientId=Guid.TryParse(node.IdentityId,out var id)?id:Guid.Empty;o.HubUrl="http://localhost/placeholder";o.CommandAssemblies=new[]{typeof(SystemInfoCommand).Assembly};});
builder.Services.AddHostedService<AgentBackgroundService>();
builder.Services.AddHostedService<NodeAnnouncer>();
builder.Services.Configure<AgentUpdateOptions>(builder.Configuration.GetSection("AgentUpdates"));
builder.Services.AddSingleton(sp=>sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AgentUpdateOptions>>().Value);
builder.Services.AddSingleton<AgentUpdateState>();
builder.Services.AddSingleton<AgentUpdateWorker>();
builder.Services.AddHostedService(sp=>sp.GetRequiredService<AgentUpdateWorker>());
builder.Services.AddControllers();
builder.Services.AddNetworkRepair(builder.Configuration);
builder.Services.AddSingleton<InstallationJobs>();
builder.Services.AddSingleton<IVendorInstallationService,VendorInstallationService>();
builder.Services.AddSingleton<GuestSessions>();
builder.Services.AddAvatar(AvatarNode.Agent);
var app=builder.Build();
Models.Autorization.Security.WebSecurityHeaders.UseMysticWebSecurity(app);
// Only the isolated compatibility lab serves the legacy browser fixtures.
var labPanel=Environment.GetEnvironmentVariable("MYSTICEGO_LAB_WEB_PANELS")=="1";
if(labPanel)
{
    app.UsePanelSocialPreviews();
    app.UseDefaultFiles();
    app.UseStaticFiles();
}
app.UseNode(hub:false);



app.MapControllers();



if(labPanel && File.Exists(Path.Combine(app.Environment.WebRootPath ?? "wwwroot", "index.html")))
    app.MapFallbackToFile("index.html");
app.Run();
