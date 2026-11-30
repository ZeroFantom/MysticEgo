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
Console.WriteLine("Workspace signature, coalescing, reconciliation, GitHub transport, billing projection and branch comparison checks passed.");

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
