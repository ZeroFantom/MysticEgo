using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using MysticEgo.Api.Local.Controllers;
using MysticEgo.Api.Orchestra;
using MysticEgo.Api.Orchestra.Controllers;
using MysticEgo.Distributed;

var dir = Directory.CreateTempSubdirectory("mobile-workplace-");
try
{
    var owner = Guid.NewGuid();
    var outsider = Guid.NewGuid();
    var global = Guid.NewGuid();
    var site = Guid.NewGuid();
    var secret = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
    string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(value)));
    var locator = Hash("mysticego-workplace-discovery-v1:" + secret);
    var hash = Hash(secret);
    var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
        ["MobileWorkplace:Enabled"]="true", ["Node:RequireLiveAccountSession"]="true", ["MobileWorkplace:Subnet"]="192.168.17.0/24",
        [$"MobileWorkplace:Bindings:{hash}"]=owner.ToString(), [$"MobileWorkplace:Sites:{locator}"]=site.ToString()
    }).Build();
    var node = new NodeOptions {
        DataPath=Path.Combine(dir.FullName,"node.db"), Managed=true, Kind=NodeKind.Local, DisplayName="Site",
        NodeId=site.ToString(), IdentityId=site.ToString(), GlobalId=global.ToString(), OrchestraUrl="https://central.invalid"
    };
    var http = new MembershipProbe(new Uri(node.OrchestraUrl+$"/api/v1/mobile-site-membership/{global}/{site}"));
    var network = new ManagedNetwork(new NodeState(node), config, http, new StationRegistry(config, node, http));
    var managed = Directory.CreateDirectory(Path.Combine(dir.FullName,"managed"));
    ManagedNode org = new(global,"global","Org",Guid.Empty,null,null,null,"https://org.invalid","test",true,[owner]);
    ManagedNode local = new(site,"local","Site",global,null,null,null,"https://site.invalid","test",true);
    void Save(ManagedNode organization, ManagedNode workplace) => File.WriteAllText(Path.Combine(managed.FullName,"nodes.json"),
        JsonSerializer.Serialize(new[]{organization,workplace},new JsonSerializerOptions(JsonSerializerDefaults.Web)));
    Save(org,local);
    static DefaultHttpContext Context(Guid id) {
        var ctx = new DefaultHttpContext {
            User=new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier,id.ToString())],"fixture"))
        };
        ctx.Request.Scheme="https";
        return ctx;
    }
    void Expect(bool value,string name) {if(!value)throw new Exception(name);}
    var central = new MobileSiteMembershipController(network,config) {ControllerContext=new(){HttpContext=Context(owner)}};
    Expect(central.Resolve(locator) is OkObjectResult,"provisioned locator lookup");
    Expect(central.Resolve(hash) is NotFoundResult,"binding hash used as locator");
    Expect(central.Check(global,site) is NoContentResult,"known member admitted");
    Expect(central.Check(Guid.NewGuid(),site) is ForbidResult,"wrong organization");
    central.ControllerContext.HttpContext=Context(outsider);
    Expect(central.Check(global,site) is ForbidResult,"unauthorized account");
    central.ControllerContext.HttpContext=Context(owner);
    Save(org,local with {Enabled=false});
    Expect(central.Resolve(locator) is NotFoundResult && central.Check(global,site) is ForbidResult,"revoked site");
    Save(org with {Enabled=false},local);
    Expect(central.Resolve(locator) is NotFoundResult && central.Check(global,site) is ForbidResult,"revoked organization");
    Save(org,local with {PublicUrl="http://site.invalid"});
    Expect(central.Resolve(locator) is NotFoundResult,"plaintext site origin");
    Save(org,local);
    async Task<IActionResult> Status(Guid actor,string? key,string ip="192.168.17.12",bool tls=true,bool forwarded=false) {
        var ctx=Context(actor);
        ctx.Request.Scheme=tls?"https":"http";
        ctx.Connection.RemoteIpAddress=IPAddress.Parse(ip);
        ctx.Request.Headers.Authorization="Bearer fixture.jwt.token";
        if(key!=null)ctx.Request.Headers.Cookie="__Secure-MysticWorkBinding="+key;
        if(forwarded)ctx.Request.Headers["Forwarded"]="for=192.168.17.12";
        var gate=new MobileWorkplaceController(node,config,http) { ControllerContext=new(){HttpContext=ctx} };
        return await gate.Status(default);
    }
    Expect(await Status(owner,null) is ForbidResult && await Status(outsider,secret) is ForbidResult,"account-bound possession");
    Expect(await Status(owner,secret,"192.168.18.1") is ForbidResult && await Status(owner,secret,"127.0.0.1") is ForbidResult,"wrong subnet");
    Expect(await Status(owner,secret,tls:false) is ForbidResult && await Status(owner,secret,forwarded:true) is ForbidResult,"direct TLS only");
    Expect(http.Calls==0,"invalid requests reached organization");
    Expect(await Status(owner,secret) is OkObjectResult && http.Calls==1,"bound phone with confirmed membership");
    http.Status=HttpStatusCode.Forbidden;
    Expect(await Status(owner,secret) is ForbidResult,"revoked membership");
    http.Status=HttpStatusCode.BadGateway;
    Expect(await Status(owner,secret) is StatusCodeResult {StatusCode:503},"unavailable organization");
    config["Node:RequireLiveAccountSession"]="false";
    Expect(await Status(owner,secret) is StatusCodeResult {StatusCode:503} && central.Check(global,site) is StatusCodeResult {StatusCode:503},"live session validation required");
    config["MobileWorkplace:Enabled"]="false";
    Expect(await Status(owner,secret) is NotFoundResult && central.Resolve(locator) is NotFoundResult && central.Check(global,site) is NotFoundResult,"disabled feature");
    Console.WriteLine("Mobile workplace discovery, direct LAN, binding, membership and revocation checks passed.");
}
finally { dir.Delete(true); }

sealed class MembershipProbe(Uri expected) : HttpMessageHandler,IHttpClientFactory
{
    public HttpStatusCode Status=HttpStatusCode.NoContent;
    public int Calls;
    public HttpClient CreateClient(string name) => name=="mysticego-live-session" ? new HttpClient(this,false) : throw new InvalidOperationException(name);
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct) {
        if(req.RequestUri!=expected || req.Headers.Authorization?.ToString()!="Bearer fixture.jwt.token" || req.Headers.Contains("Cookie"))
            throw new Exception("Invalid destination or credential boundary");
        Calls++;
        return Task.FromResult(new HttpResponseMessage(Status));
    }
}
