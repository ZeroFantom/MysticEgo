// Static architecture contracts until full integration testing is available.
using System;
using System.IO;
using System.Linq;
var root = Directory.GetCurrentDirectory();
while (!File.Exists(Path.Combine(root, "MysticEgo.Distributed.slnx")))
{
    var parent = Directory.GetParent(root)?.FullName ?? throw new InvalidOperationException("Project root not found");
    root = parent;
}
string Read(string rel) => File.ReadAllText(Path.Combine(root, rel.Replace('/', Path.DirectorySeparatorChar)));
void Check(bool condition, string message) { if (!condition) throw new Exception(message); Console.WriteLine("PASS " + message); }
foreach (var host in new[] { "Agent", "AuditOrchestra", "Global", "Local", "Orchestra" })
{
    var program = Read($"services/Api.{host}/Program.cs");
    Check(program.Contains("AddControllers(") && program.Contains("MapControllers("), $"MVC enabled: {host}");
}
foreach (var file in new[] { "LmStudioBridge.cs", "NetworkRepair.cs", "Endpoints.cs", "VendorInstaller.cs", "LangamePlugin.cs", "AgentUpdate.cs", "SetupOnboarding.cs", "ProfilesSocial.cs", "VpnManagement.cs" })
    Check(!Read("services/MysticEgo.Distributed/" + file).Contains(".MapPost("), $"No HTTP endpoints in {file}");
Check(!Read("services/MysticEgo.Soul/SoulEngine.cs").Contains(".MapPost("), "Soul service not an endpoint map");
Check(!Read("services/MysticEgo.Avatar/AvatarEndpoints.cs").Contains(".MapPost("), "Avatar service not an endpoint map");
foreach (var name in new[] { "Agent", "AuditOrchestra" })
{
    var controller = Read($"services/Api.{name}/Controllers/AssistantController.cs");
    Check(controller.Contains("[HttpPost(\"chat\")]") && controller.Contains("[HttpPost(\"proposals/{id:guid}/confirm\")]") && controller.Contains("[Authorize]"), $"Assistant routes retained: {name}");
}
Check(Read("services/Api.Orchestra/Program.cs").Contains("AddApplicationPart"), "WorldAI controller application part");
Check(Read("services/MysticEgo.Distributed/Bootstrap.cs").Contains("AddNodeApiServices"), "Node services registered");
Check(Read("services/MysticEgo.Distributed/NodeControllers.cs").Contains("class NodeCommandsController"), "Core node controllers present");
Console.WriteLine("API structural smoke passed (does not replace compilation/e2e)");

// Legacy transport/bootstrap routes are intentionally retained until moved to MVC.
// Match exact route expressions and counts, not whole files, so new domain endpoints still fail.
var legacy = new System.Collections.Generic.Dictionary<string, string[]>
{
    ["services/Api.Orchestra/Program.cs"] = [
        "GET /metrics", "GET /api/v1/public/metrics-scrape", "GET /audit-portal/release-info.json", "GET /audit-portal/{**route}"],
    ["services/MysticEgo.Distributed/Bootstrap.cs"] = ["GET /api/v1/public/runtime"],
    ["services/Api.Capacity/Program.cs"] = ["POST /api/v1/stations/capacity", "GET /api/v1/capacity", "GET /health"],
    ["services/MysticEgo.Distributed/BrowserSessionGateway.cs"] = ["GET /api/auth/browser/status", "GET /api/auth/browser/external/telegram/status", "POST /api/auth/browser/external/telegram/start", "GET /api/auth/browser/external/telegram/callback", "GET /api/auth/browser/external/vk/status", "POST /api/auth/browser/external/vk/start", "GET /api/auth/browser/external/vk/callback", "POST /api/auth/browser/ + action"],
    // Explicit isolated local browser transport; no domain authority or wildcard routes.
    ["services/MysticEgo.Distributed/BrowserPasskeyPilot.cs"] = ["POST /api/auth/browser/passkey/begin", "POST /api/auth/browser/passkey/complete", "POST /api/auth/browser/passkey/cancel", "GET /api/auth/browser/passkey/manage/list", "POST /api/auth/browser/passkey/manage/begin", "POST /api/auth/browser/passkey/manage/complete", "POST /api/auth/browser/passkey/manage/revoke"],
    ["services/MysticEgo.Distributed/BrowserKycStatusPilot.cs"] = ["GET /api/auth/browser/kyc/status"],
    ["services/MysticEgo.Distributed/BrowserMfaPilot.cs"] = ["POST /api/auth/browser/mfa/begin", "POST /api/auth/browser/mfa/complete", "POST /api/auth/browser/mfa/cancel"],
    ["services/MysticEgo.Distributed/AuthGateway.cs"] = [
        "POST /api/auth/ + action", "GET /api/auth/credential-policy", "GET /api/auth/presentation", "POST /api/auth/presentation",
        "GET /api/auth/ + action", "POST /api/auth/ + action", "POST /api/auth/sessions/{id:guid}/revoke",
        "POST /api/auth/audit/register", "GET /api/auth/audit/registration-documents"]
};
foreach(var f in Directory.GetFiles(Path.Combine(root,"services"),"*.cs",SearchOption.AllDirectories))
{
    var relative=Path.GetRelativePath(root,f).Replace('\\','/');
    if(relative.Split('/').Any(x=>x is "obj" or "bin"))continue;
    var body=File.ReadAllText(f);
    var routes=System.Text.RegularExpressions.Regex.Matches(body, "\\.Map(Get|Post|Put|Delete|Patch)\\s*\\(");
    var remaining=legacy.TryGetValue(relative,out var allowed)?allowed.ToList():new System.Collections.Generic.List<string>();
    foreach(System.Text.RegularExpressions.Match route in routes)
    {
        var tail=body[(route.Index+route.Length)..];
        var literal=System.Text.RegularExpressions.Regex.Match(tail,"^\\s*\"([^\"]+)\"(\\s*\\+\\s*action)?");
        var key=route.Groups[1].Value.ToUpperInvariant()+" "+literal.Groups[1].Value+(literal.Groups[2].Success?" + action":"");
        Check(literal.Success&&remaining.Remove(key),"Known bootstrap route: "+relative+" "+key);
    }
    Check(remaining.Count==0,"All expected bootstrap routes retained: "+relative);
    Check(true,"Attribute MVC routes: "+relative);
}

var kycRelay=Read("services/MysticEgo.Distributed/BrowserKycStatusPilot.cs");
Check(kycRelay.Contains("BrowserSession:KycStatusPilot:Enabled")&&kycRelay.Contains("IsDevelopment()")&&
    kycRelay.Contains("IsLocalOrigin(origin)")&&kycRelay.Contains("IsLocalAuth(node.AuthUrl)")&&
    kycRelay.Contains(".RequireAuthorization()")&&!kycRelay.Contains(".AllowAnonymous()")&&
    !kycRelay.Contains(".MapPost("),"KYC relay remains an explicit local read-only authorized transport");

var queue = new MysticEgo.Distributed.AvatarHandoffQueue();
Check(queue.Request("owner", new("shell", .5)) is null, "Reject unknown avatar motion");
Check(queue.Request("owner", new("walk", double.NaN)) is null, "Reject invalid position");
Check(queue.Request("owner", new("walk", .5, double.NaN)) is null, "Reject invalid motion phase");
Check(queue.Request("owner", new("walk", .5, 0, "unknown")) is null, "Reject unknown visual mood");
var handoff = queue.Request("owner", new("walk", .5, 1.25, "happy")) ?? throw new Exception("Handoff not created");
Check(queue.Status("other", handoff.Id) is null && queue.Claim("other") is null, "Handoff owner isolation");
Check(queue.Request("owner", new("perch", .3)) is null, "Single pending handoff");
var claim = queue.Claim("owner") ?? throw new Exception("No claim");
Check(claim.Request.PhaseSeconds == 1.25 && claim.Request.Mood == "happy", "Handoff preserves motion phase and visual mood");
Check(queue.Claim("owner") is null, "No duplicate claim");
Check(!queue.Complete("owner", handoff.Id, new("wrong", true)), "Reject invalid claim proof");
Check(!queue.Complete("other", handoff.Id, new(claim.Proof, true)), "Reject wrong owner completion");
Check(queue.Complete("owner", handoff.Id, new(claim.Proof, true)), "Accept valid handoff completion");
Check(queue.Status("owner", handoff.Id)?.Status == "started", "Started state visible to owner");
Check(!queue.Complete("owner", handoff.Id, new(claim.Proof, true)), "No replay of completion");

var pcOwner=Guid.NewGuid();var pcTarget=Guid.NewGuid();
Check(MysticEgo.Distributed.MobilePcPolicy.OwnerAllowed(pcOwner,pcOwner.ToString())&&!MysticEgo.Distributed.MobilePcPolicy.OwnerAllowed(Guid.NewGuid(),pcOwner.ToString())&&!MysticEgo.Distributed.MobilePcPolicy.OwnerAllowed(pcOwner,null),"PC diagnostics owner opt-in");
Check(MysticEgo.Distributed.MobilePcPolicy.Targets(pcTarget+";bad;"+Guid.Empty).SetEquals(new[]{pcTarget}),"PC diagnostics fixed targets");
Check(MysticEgo.Distributed.MobilePcPolicy.ActionAllowed("system.health")&&!MysticEgo.Distributed.MobilePcPolicy.ActionAllowed("app.launch")&&!MysticEgo.Distributed.MobilePcPolicy.ActionAllowed("shell"),"PC diagnostics read-only allowlist");
using(var pcData=System.Text.Json.JsonDocument.Parse("""{"uptimeMs":42,"agentThreads":3,"host":"private-host","token":"private-token","agentWorkingSetBytes":"invalid"}"""))
{
    var safe=MysticEgo.Distributed.MobilePcPolicy.Filter("system.health",pcData.RootElement);
    Check(safe.Count==2&&safe.ContainsKey("uptimeMs")&&safe.ContainsKey("agentThreads"),"PC diagnostics filtered numeric output");
}
using(var pcIntegrations=System.Text.Json.JsonDocument.Parse("""{"lmStudioApi":true,"openRgb":false,"note":"private","nvidia":123}"""))
    Check(MysticEgo.Distributed.MobilePcPolicy.Filter("integrations.status",pcIntegrations.RootElement).Count==2,"PC diagnostics filtered boolean output");

var launchQueue=new MysticEgo.Distributed.MobileLaunchQueue();
var launchNow=DateTimeOffset.UtcNow;
var launchPath=Path.GetFullPath("synthetic-executable");
Check(!MysticEgo.Distributed.MobileLaunchQueue.ValidAlias("../bad")&&!MysticEgo.Distributed.MobileLaunchQueue.ValidAlias("app\n"),"Mobile launch alias restriction");
var launch=launchQueue.Propose("owner","editor",launchPath,launchNow)??throw new Exception("Proposal missing");
Check(launchQueue.Read("other",launch.Id,launchNow)==null&&launchQueue.Decide("other",launch.Id,true,launchNow)==null,"Mobile launch owner isolation");
Check(launchQueue.Finish("owner",launch.Id,true,launchNow)==null,"Mobile launch requires local claim");
Check(launchQueue.Decide("owner",launch.Id,true,launchNow)?.State=="claimed"&&launchQueue.Decide("owner",launch.Id,true,launchNow)==null,"Mobile launch claim once");
Check(launchQueue.Finish("owner",launch.Id,true,launchNow)?.State=="launch-requested"&&launchQueue.Finish("owner",launch.Id,true,launchNow)==null,"Mobile launch receipt once");
var expiredLaunch=launchQueue.Propose("owner","editor",launchPath,launchNow)!;
Check(launchQueue.Decide("owner",expiredLaunch.Id,true,launchNow.AddMinutes(3))==null&&launchQueue.Read("owner",expiredLaunch.Id,launchNow.AddMinutes(3))?.State=="expired","Mobile launch expiration");
var declinedLaunch=launchQueue.Propose("owner","editor",launchPath,launchNow.AddMinutes(3))!;
Check(launchQueue.Decide("owner",declinedLaunch.Id,false,launchNow.AddMinutes(3))?.State=="declined"&&launchQueue.Finish("owner",declinedLaunch.Id,true,launchNow.AddMinutes(3))==null,"Mobile launch denial");

// Tutorials must only navigate the consenting session's advertised routes.
var interfaceGuide=new MysticEgo.Distributed.InterfaceAutomation();
var tutorialFrame=new MysticEgo.Distributed.InterfaceAutomation.Frame("/",new[]{new MysticEgo.Distributed.InterfaceAutomation.Target("/","Overview"),new("/collective","Collective"),new("/settings","Settings"),new("/faq","FAQ")});
var tutorialSession=interfaceGuide.Open("tutorial-owner","Audit",tutorialFrame);
Check(tutorialSession.Tutorials.Length==1&&tutorialSession.Tutorials[0].Id=="first-steps","Tutorial catalog respects available navigation");
var lessonAction=interfaceGuide.TutorialStep("tutorial-owner",tutorialSession.Id,"first-steps",1).Pending!;
Check(lessonAction.Path=="/collective"&&lessonAction.Tutorial?.Index==1,"Fixed tutorial step queued");
var seen=interfaceGuide.Poll("tutorial-owner",tutorialSession.Id,tutorialFrame with {Path="/collective"},new(lessonAction.Id,"done","/collective"));
Check(seen.Last?.State=="done"&&seen.Pending is null,"Tutorial verifies observed route");
bool denied=false;try{interfaceGuide.TutorialStep("tutorial-owner",tutorialSession.Id,"infrastructure",0);}catch(Exception){denied=true;}
Check(denied,"Tutorial cannot expose hidden routes");
denied=false;try{interfaceGuide.TutorialStep("tutorial-owner",tutorialSession.Id,"first-steps",-1);}catch(Exception){denied=true;}
Check(denied,"Tutorial rejects invalid index");
var pendingLesson=interfaceGuide.TutorialStep("tutorial-owner",tutorialSession.Id,"first-steps",0).Pending!;
denied=false;try{interfaceGuide.TutorialStep("tutorial-owner",tutorialSession.Id,"first-steps",1);}catch(Exception){denied=true;}
Check(denied,"Tutorial rejects concurrent action");
var wrongView=interfaceGuide.Poll("tutorial-owner",tutorialSession.Id,tutorialFrame with {Path="/collective"},new(pendingLesson.Id,"done","/"));
Check(wrongView.Last?.State=="failed","Tutorial cannot report success on wrong route");
denied=false;try{interfaceGuide.TutorialStep("another-owner",tutorialSession.Id,"first-steps",0);}catch(Exception){denied=true;}
Check(denied,"Tutorial session owner isolation");
interfaceGuide.Close("tutorial-owner",tutorialSession.Id);
denied=false;try{interfaceGuide.TutorialStep("tutorial-owner",tutorialSession.Id,"first-steps",0);}catch(Exception){denied=true;}
Check(denied,"Closed tutorial cannot navigate");

// Generic capability transport must remain disabled even if a future host registers MCP DI.
var genericMcp=Read("core/Models.Commands.Mcp/McpEndpoints.cs");
Check(genericMcp.Contains("throw new InvalidOperationException")&&!genericMcp.Contains(".MapPost(")&&!genericMcp.Contains(".MapGet(")&&!genericMcp.Contains("DispatchAsync("),"Generic MCP mapper fails closed");
foreach(var folder in new[]{"core","services"})
foreach(var file in Directory.GetFiles(Path.Combine(root,folder),"*.cs",SearchOption.AllDirectories))
{
    var relative=Path.GetRelativePath(root,file).Replace('\\','/');
    if(relative.Split('/').Any(x=>x is "obj" or "bin")||relative=="core/Models.Commands.Mcp/McpEndpoints.cs")continue;
    Check(!System.Text.RegularExpressions.Regex.IsMatch(File.ReadAllText(file),@"\.MapMcpEndpoints\s*\("),"No generic MCP transport registration: "+relative);
}

var agentInstaller=Read("tools/MysticEgo.Installer/NativeDeployment.cs");
Check(agentInstaller.Contains("execution-ledger.enabled")&&agentInstaller.Contains("Previously",StringComparison.OrdinalIgnoreCase)&&agentInstaller.Contains("Refusing to recreate")&&agentInstaller.Contains("Node__RequireDurableExecutionLedger")&&agentInstaller.Contains("--validate-execution-ledger"),"Native execution ledger sticky activation and missing-store refusal");
var agentUpdater=Read("services/Api.Agent/install-agent-update.ps1");
Check(agentUpdater.Contains(".db-wal")&&agentUpdater.Contains(".db-shm")&&agentUpdater.Contains(".db-journal")&&agentUpdater.Contains("execution-ledger.enabled"),"Agent updater preserves replay ledger sidecars and marker");

var dockerInstaller=Read("tools/MysticEgo.Installer/Program.cs");
Check(dockerInstaller.Contains("create_host_path: false")&&dockerInstaller.Contains("agent-execution.enabled")&&dockerInstaller.Contains("--initialize-execution-ledger")&&dockerInstaller.Contains("--validate-execution-ledger"),"Docker execution ledger bind and explicit initialization");
var stationLauncher=Read("tools/MysticEgo.Installer/LabHost.cs");
Check(stationLauncher.Contains("VerifyLedgerBinary")&&stationLauncher.Contains("MYSTICEGO_EXECUTION_LEDGER_V1_OK")&&stationLauncher.Contains("Existing station execution ledger missing"),"Station ledger sticky activation and binary support gate");

LocalDiscoveryChecks.Run(Check);
