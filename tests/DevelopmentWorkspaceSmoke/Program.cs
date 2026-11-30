using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using MysticEgo.Api.Orchestra;
using Microsoft.Extensions.Configuration;
using MysticEgo.Api.Orchestra.Development;

static void Check(bool condition,string message){if(!condition)throw new Exception(message);}
var secret=new string('s',40);
var body=Encoding.UTF8.GetBytes("{\"repository\":{\"full_name\":\"ZeroFantom/MysticEgo\"}}");
var signature="sha256="+Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret),body)).ToLowerInvariant();
Check(WorkspaceWebhookSignature.Verify(secret,signature,body),"Valid webhook rejected");
Check(!WorkspaceWebhookSignature.Verify(secret,signature,Encoding.UTF8.GetBytes("{}")),"Modified payload accepted");
Check(!WorkspaceWebhookSignature.Verify("wrong",signature,body),"Wrong secret accepted");
Check(!WorkspaceWebhookSignature.Verify(secret,"sha256="+new string('x',64),body),"Malformed signature accepted");
Check(!WorkspaceWebhookSignature.Verify(secret,null,body),"Missing signature accepted");
var signal=new WorkspaceSyncSignal();
Check(!signal.Consume(),"Unexpected signal");signal.Request();signal.Request();
Check(signal.Consume()&&!signal.Consume(),"Webhook bursts not coalesced");

var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
 ["DevelopmentGitHub:Token"]="test-only",["DevelopmentGitHub:AllowWrites"]="false"
}).Build();
var handler=new FakeHandler();
var client=new WorkspaceGitHubClient(new FakeFactory(handler),config);
await client.Rest(HttpMethod.Get,"issues/1/comments?per_page=100&page=1",null,default);
Check(handler.Calls==1&&handler.LastUri=="https://api.github.com/repos/ZeroFantom/MysticEgo/issues/1/comments?per_page=100&page=1","Fixed GitHub route not preserved");
try{await client.Rest(HttpMethod.Get,"../other",null,default);throw new Exception("Invalid route accepted");}catch(ArgumentException){}
try{await client.Rest(HttpMethod.Post,"issues",new{title="test"},default);throw new Exception("Write accepted without consent");}catch(InvalidOperationException){}
Check(handler.Calls==1,"Rejected request reached transport");
var pending=new WorkspaceItem{Id=Guid.NewGuid(),Title="Original title",Body="Original body",SyncState="publishing"};
var exact=pending.Body+"\n\n<!-- mysticego-workspace:"+pending.Id.ToString("D")+" -->";
Check(DevelopmentWorkspace.MatchesPublication(pending,pending.Title,exact),"Exact pending publication rejected");
Check(!DevelopmentWorkspace.MatchesPublication(pending,"Other title",exact),"Marker alone accepted");
Check(!DevelopmentWorkspace.MatchesPublication(pending,pending.Title,"Changed "+exact),"Changed body accepted");
pending.SyncState="local";
Check(!DevelopmentWorkspace.MatchesPublication(pending,pending.Title,exact),"Unpublished record matched");
// Branch comparison is parsed from GitHub metadata, not inferred from names.
var head=JsonNode.Parse("""{"commit":{"message":"Actual head description","author":{"name":"Test author"},"committer":{"date":"2026-01-01T00:00:00Z"}}}""")!;
var compare=JsonNode.Parse("""{"ahead_by":3,"behind_by":2,"total_commits":3,"status":"diverged","base_commit":{"sha":"base"},"files":[{"filename":"frontend/a.ts","additions":7,"deletions":2},{"filename":"services/b.cs","additions":3,"deletions":1}]}""")!;
var detail=JsonSerializer.SerializeToNode(GitHubPanel.DescribeBranch(head,compare,new string('a',40)))!;
Check(detail["ahead"]!.GetValue<int>()==3&&detail["behind"]!.GetValue<int>()==2,"Compare divergence");
Check(detail["changedFiles"]!.GetValue<int>()==2&&detail["additions"]!.GetValue<long>()==10&&detail["deletions"]!.GetValue<long>()==3,"Compare file metrics");
Check(detail["message"]!.ToString()=="Actual head description"&&detail["modules"]!.AsArray().Count==2,"Actual head and modules");
var partial=JsonSerializer.SerializeToNode(GitHubPanel.DescribeBranch(head,JsonNode.Parse("{}")!,new string('a',40)))!;
Check(partial["changedFiles"] is null&&partial["additions"] is null&&partial["ahead"] is null,"Unknown metrics must not become zero");
var many=new JsonArray();for(var i=0;i<300;i++)many.Add(new JsonObject{["filename"]="module/"+i,["additions"]=1,["deletions"]=0});
var truncated=JsonSerializer.SerializeToNode(GitHubPanel.DescribeBranch(head,new JsonObject{["files"]=many},new string('a',40)))!;
Check(truncated["filesTruncated"]!.GetValue<bool>(),"Bounded compare explicitly marked");
// Billing exposes only whitelisted finance and service fields.
var finance=JsonNode.Parse("""{"finances":{"balance":12.5,"currency":"RUB","hourly_fee":0.41,"hours_left":30,"autopay_card_info":"secret"}}""")!.AsObject();
var costs=JsonNode.Parse("""{"services_costs":[{"type":"server","service_id":42,"cost":300,"total_cost":350,"info":{"name":"test","password":"secret"}}]}""")!.AsObject();
var billing=InfrastructureBilling.Project(finance,costs,DateTimeOffset.UtcNow);
Check(billing.Balance==12.5m&&billing.HourlyFee==0.41m&&billing.MonthlyFee is null,"Billing projection and missing values");
Check(billing.Services.Single().TotalCost==350&&billing.Services.Single().Id=="42","Service cost projection");
Check(!JsonSerializer.Serialize(billing).Contains("secret"),"Sensitive provider fields leaked");
Check(!InfrastructureBilling.Project(finance,null,DateTimeOffset.UtcNow).CostsAvailable,"Missing cost detail reported as available");
var billingConfig=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
 ["Timeweb:Billing:Token"]="fake-billing",["Timeweb:Billing:Enabled"]="true"
}).Build();
var billingClient=new TimewebApiClient(new FakeFactory(handler),billingConfig);
Check(!new InfrastructureBilling(billingClient,billingConfig).Configured,"Billing allowed without explicit owner ID");
try{await billingClient.GetBilling("servers/42/start",default);throw new Exception("Billing mutation accepted");}catch(ArgumentException){}
Check(handler.Calls==1,"Rejected billing route reached transport");
// Studio identity is independent of source repository and physical instance.
var studioId=Guid.NewGuid();var instanceId=Guid.NewGuid();var replicaId=Guid.NewGuid();
IConfiguration StudioConfig(Guid studio,Guid instance,Guid primary,string role)=>new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
 ["Studio:Id"]=studio.ToString(),["Studio:InstanceId"]=instance.ToString(),["Studio:PrimaryInstanceId"]=primary.ToString(),["Studio:Role"]=role
}).Build();
var primaryTopology=StudioTopology.Read(StudioConfig(studioId,instanceId,instanceId,"primary"));
primaryTopology.EnsureRunnable();primaryTopology.ValidateNode(instanceId.ToString());
Check(primaryTopology.Configured&&primaryTopology.Role=="primary","Primary classification failed");
var replicaTopology=StudioTopology.Read(StudioConfig(studioId,replicaId,instanceId,"replica"));
Check(replicaTopology.StudioId==primaryTopology.StudioId&&replicaTopology.InstanceId!=primaryTopology.InstanceId&&!replicaTopology.ReplicaSupported,"Replica classification failed");
void RejectTopology(Action action,string message){try{action();}catch(InvalidOperationException){return;}throw new Exception(message);}
RejectTopology(replicaTopology.EnsureRunnable,"Replica must not start a second writer");
RejectTopology(()=>StudioTopology.Read(StudioConfig(studioId,replicaId,instanceId,"primary")),"Inconsistent primary allowed");
RejectTopology(()=>primaryTopology.ValidateNode(replicaId.ToString()),"Mismatched node ID accepted");
RejectTopology(()=>StudioTopology.Read(StudioConfig(studioId,instanceId,instanceId,"replica")),"Self-parent replica accepted");
var other=StudioTopology.Read(StudioConfig(Guid.NewGuid(),replicaId,replicaId,"primary"));
Check(other.StudioId!=primaryTopology.StudioId&&other.Role=="primary","Independent studio classification failed");
Check(!StudioTopology.Read(new ConfigurationBuilder().Build()).Configured,"Legacy deployment silently classified");
// The registry differentiates same-studio replicas from independent studio candidates.
Check(StudioRegistry.ValidTarget(primaryTopology,"replica",studioId,replicaId),"Same-studio replica rejected");
Check(!StudioRegistry.ValidTarget(primaryTopology,"replica",other.StudioId!.Value,replicaId),"Foreign studio admitted as replica");
Check(!StudioRegistry.ValidTarget(primaryTopology,"peer",studioId,replicaId),"Local replica admitted as federation peer");
Check(StudioRegistry.ValidTarget(primaryTopology,"peer",other.StudioId!.Value,replicaId),"Independent studio candidate rejected");
Check(!StudioRegistry.ValidTarget(primaryTopology,"replica",studioId,instanceId),"Primary admitted as own replica");
Check(!StudioRegistry.ValidTarget(replicaTopology,"peer",other.StudioId!.Value,Guid.NewGuid()),"Replica allowed to authorize foreign studio");
Check(!StudioRegistry.ValidTarget(StudioTopology.Read(new ConfigurationBuilder().Build()),"replica",studioId,replicaId),"Unclassified installation allowed registration");
using(var signer=RSA.Create(2048))
using(var foreignSigner=RSA.Create(2048))
{
 var key=Convert.ToBase64String(signer.ExportSubjectPublicKeyInfo());
 var fingerprint=StudioRegistry.KeyFingerprint(key);
 Check(fingerprint.Length==64,"Invalid fingerprint");
 var candidate=new StudioRegistry.CreateInput("replica",studioId,replicaId,"Replica A",key);
 var registrationId=Guid.NewGuid();var expires=DateTimeOffset.UtcNow.AddMinutes(15);
 var challenge=StudioRegistry.BuildChallenge(primaryTopology,candidate,registrationId,fingerprint,expires,"nonce-a");
 string Sign(string message)=>Convert.ToBase64String(signer.SignData(Encoding.UTF8.GetBytes(message),HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1));
 var proof=Sign(challenge);
 Check(StudioRegistry.VerifyProof(key,challenge,proof),"Valid possession proof rejected");
 Check(!StudioRegistry.VerifyProof(key,challenge+"\n",proof),"Modified challenge accepted");
 Check(!StudioRegistry.VerifyProof(key,StudioRegistry.BuildChallenge(primaryTopology,candidate,registrationId,fingerprint,expires,"nonce-b"),proof),"Renewed challenge accepts old proof");
 Check(!StudioRegistry.VerifyProof(key,StudioRegistry.BuildChallenge(primaryTopology,candidate with {Kind="peer",StudioId=other.StudioId!.Value},registrationId,fingerprint,expires,"nonce-a"),proof),"Cross-role proof accepted");
 Check(!StudioRegistry.VerifyProof(Convert.ToBase64String(foreignSigner.ExportSubjectPublicKeyInfo()),challenge,proof),"Foreign key accepted");
 Check(!StudioRegistry.VerifyProof(key,challenge,"not-base64!"),"Malformed signature accepted");
}
Console.WriteLine("Workspace, billing, studio topology and registration proof contracts passed.");

sealed class FakeFactory(FakeHandler handler):IHttpClientFactory
{
 public HttpClient CreateClient(string name)=>new(handler,false);
}
sealed class FakeHandler:HttpMessageHandler
{
 public int Calls{get;private set;}
 public string? LastUri{get;private set;}
 protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
 {
  Calls++;LastUri=request.RequestUri?.AbsoluteUri;
  return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent("[]")});
 }
}
