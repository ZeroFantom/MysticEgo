using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using MysticEgo.Distributed;
using MysticEgo.Api.Orchestra;
JsonObject Asset(string name,string state="uploaded") => new(){["name"]=name,["state"]=state};
JsonObject Release(string tag,string date,bool draft,params JsonObject[] assets) => new(){["tag_name"]=tag,["published_at"]=date,["draft"]=draft,["assets"]=new JsonArray(assets)};
var data=new JsonArray(
 Release("v1","2026-01-01T00:00:00Z",false,Asset("MysticEgo-Desktop-win-x64.zip"),Asset("MysticEgo-Desktop-linux-x64.zip"),Asset("MysticEgo-CloudDesk-linux-x64.zip")),
 Release("v2","2026-02-01T00:00:00Z",false,Asset("MysticEgo-AuditDesktop-win-x64.exe"),Asset("MysticEgo-AgentDesktop-linux-x64.run"),Asset("MysticEgo-LocalDesktop-win-x64.exe","new"),Asset("MysticEgo-CloudDesk-linux-x64.run"),Asset("MysticEgo-ControlDesktop-win-x64.exe")),
 Release("v3","2026-03-01T00:00:00Z",true,Asset("MysticEgo-AuditDesktop-win-x64.exe")));
var validApk=Asset("MysticEgo-Mobile-Android.apk");
validApk["digest"]="sha256:"+new string('a',64);
data.Add(Release("v4","2026-04-01T00:00:00Z",false,validApk));
data.Add(Release("v5","2026-05-01T00:00:00Z",false,Asset("MysticEgo-Mobile-Android.apk")));
data.Add(Release("v6","2026-06-01T00:00:00Z",true,(JsonObject)validApk.DeepClone()));
var user=GitHubPanel.SelectDesktopDownloads(data,false);
var owner=GitHubPanel.SelectDesktopDownloads(data,true);
void Assert(bool ok,string msg){if(!ok)throw new Exception(msg);}
Assert(user["audit-windows"].Tag=="v2"&&user["audit-windows"].Format=="exe","draft ignored");
Assert(user["agent-linux"].FileName=="MysticEgo-AgentDesktop-linux-x64.run","role-specific RUN");
Assert(!user.ContainsKey("local-windows"),"not uploaded ignored");
Assert(user["windows"].Format=="zip"&&user["linux"].Tag=="v1","legacy compatibility");
Assert(!user.ContainsKey("cloud-linux"),"no developer installers in public result");
Assert(owner["cloud-linux"].Format=="run"&&!owner.ContainsKey("control-windows"),"unified developer product; retired installer ignored");
Assert(owner["linux"].Format=="zip","developer fallback");
Assert(user["android"].Tag=="v4"&&user["android"].Format=="apk","Android requires published uploaded APK with SHA-256 metadata");
Assert(!owner.ContainsKey("android"),"Android is a public app, not CloudDesk");
Console.WriteLine("Desktop and Android download contracts passed");

foreach (var authenticated in new[] { false, true })
{
    var folder = Directory.CreateTempSubdirectory("mystic-download-");
    try
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["PanelGitHub:Token"] = authenticated ? "fixture-token" : null
        }).Build();
        var factory = new LimitedGitHub();
        var state = new NodeState(new NodeOptions { DataPath = Path.Combine(folder.FullName, "node.db") });
        var panel = new GitHubPanel(factory, config, state);
        var controller = new GitHubPanelController(panel, new DevelopmentTeam(state, config))
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        for (var i = 0; i < 2; i++)
        {
            var result = (ObjectResult)await controller.PublicDesktops(CancellationToken.None);
            var payload = JsonSerializer.SerializeToElement(result.Value);
            Assert(result.StatusCode == 429, "rate quota reaches the caller");
            Assert(payload.GetProperty("authenticated").GetBoolean() == authenticated, "quota scope");
            Assert(controller.Response.Headers.RetryAfter.Count == 1, "retry header");
        }
        Assert(factory.Requests == 1, "second call respects the upstream cooldown");
        Assert(factory.SawToken == authenticated, "configured authentication mode");
    }
    finally
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        folder.Delete(recursive: true);
    }
}
Console.WriteLine("GitHub anonymous and token quota diagnostics passed");

sealed class LimitedGitHub : HttpMessageHandler, IHttpClientFactory
{
    public int Requests { get; private set; }
    public bool SawToken { get; private set; }
    public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        Requests++;
        SawToken = request.Headers.Authorization is not null;
        var response = new HttpResponseMessage(HttpStatusCode.Forbidden);
        response.Headers.Add("X-RateLimit-Remaining", "0");
        response.Headers.Add("X-RateLimit-Reset", DateTimeOffset.UtcNow.AddMinutes(2).ToUnixTimeSeconds().ToString());
        return Task.FromResult(response);
    }
}
