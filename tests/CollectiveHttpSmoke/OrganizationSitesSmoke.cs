using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MysticEgo.Api.Orchestra;
using MysticEgo.Api.Orchestra.Controllers;
using MysticEgo.Distributed;
using MysticEgo.Deployment;

internal static class OrganizationSitesSmoke
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = new(2026, 12, 14, 11, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class Probe(Guid global, string parent) : HttpMessageHandler, IHttpClientFactory
    {
        public Action? OnAccountCheck;
        public HttpStatusCode ParentStatus = HttpStatusCode.NoContent;
        public HttpStatusCode AccountStatus = HttpStatusCode.NoContent;
        public HttpClient CreateClient(string name) => new(this, false);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var path = request.RequestUri?.AbsolutePath;
            var token = request.Headers.Authorization?.Parameter;
            if (path == $"/api/auth/devices/validate/{global:D}/global" && token == parent)
                return Task.FromResult(new HttpResponseMessage(ParentStatus));
            if (path == "/api/auth/sessions/validate" && token == "fixture.account")
            {
                OnAccountCheck?.Invoke();
                return Task.FromResult(new HttpResponseMessage(AccountStatus));
            }
            throw new Exception("Unexpected site overview probe");
        }
    }

    public static async Task Run(Guid global, ParentAuthorization boundary, string parent)
    {
        var folder = Directory.CreateTempSubdirectory("global-sites-");
        try
        {
            var actor = Guid.NewGuid();
            var site = Guid.NewGuid();
            var account = new ClaimsPrincipal(new ClaimsIdentity(new[] {
                new Claim(ClaimTypes.NameIdentifier, actor.ToString("D")),
                new Claim("token_use", "account"), new Claim("mystic_session", Guid.NewGuid().ToString("D"))
            }, "test"));
            using var probe = new Probe(global, parent);
            var config = new ConfigurationBuilder().Build();
            var options = new NodeOptions {DataPath = Path.Combine(folder.FullName,"state.db"), AuthUrl = "https://auth.fixture.invalid"};
            var clock = new Clock();
            using var stations = new StationRegistry(config, options, probe, clock);
            var state = new NodeState(options);
            var network = new ManagedNetwork(state, config, probe, stations);
            var controller = new OrganizationSitesController(network, boundary, probe, options) {
                ControllerContext = new ControllerContext {HttpContext = new DefaultHttpContext { User = account }}
            };
            var request = controller.Request;
            request.Headers.Authorization = "Bearer fixture.account";
            ManagedNode Node(Guid id, string kind, Guid owner) =>
                new(id, kind, kind, owner, null, null, null, "", "", true);
            var org = Node(global, "global", Guid.Empty) with {OwnerId = Guid.NewGuid(), Members = [actor]};
            var foreign = Node(Guid.NewGuid(), "global", Guid.Empty) with {OwnerId = actor};
            var registry = Directory.CreateDirectory(Path.Combine(folder.FullName, "managed"));
            var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            var office = Node(site, "local", global) with { Mode = "native", PublicUrl = "https://office.invalid" };
            var other = Node(Guid.NewGuid(), "local", foreign.Id);
            var pc1 = Node(Guid.NewGuid(), "agent", site) with { Name = "PC1" };
            var pc10 = Node(Guid.NewGuid(), "agent", site) with { Name = "PC10" };
            var disabled = Node(Guid.NewGuid(), "agent", site) with { Name = "PC2", Enabled = false, Machine = new string('e', 64) };
            var pending = Node(Guid.NewGuid(), "agent", site) with { Name = "PC3" };
            var old = Node(Guid.NewGuid(), "agent", site) with { Name = "PC4" };
            var owner = org with { Members = [], OwnerId = actor };
            var second = Node(Guid.NewGuid(), "local", global) with { Name = "second" };
            var secondPc = Node(Guid.NewGuid(), "agent", second.Id) with { Name = "PC20" };
            var foreignPc = Node(Guid.NewGuid(), "agent", other.Id) with { Name = "secret-foreign" };
            var foreignOwner = Guid.NewGuid();
            var home = Node(Guid.NewGuid(), "audit", Guid.Empty) with { Name = "secret-home", OwnerId = actor };
            void Write(ManagedNode current, bool enabled = true, bool moved = false, bool pair = false, bool transfer = false)
            {
                var entries = new List<ManagedNode> {
                    current, pair ? foreign with { OwnerId = foreignOwner } : foreign, office with { Enabled = enabled }, other,
                    pc1 with { ParentId = moved ? other.Id : transfer ? second.Id : site },
                    pc10, disabled, pending, old, home, foreignPc
                };
                if (pair) entries.AddRange([second, secondPc]);
                File.WriteAllText(Path.Combine(registry.FullName, "nodes.json"), JsonSerializer.Serialize(entries, json));
            }
            Write(org);

            Task<IActionResult> Read() => controller.Get(default);
            Task<IActionResult> Inventory() => controller.Stations(site, default);
            if (await Read() is not ForbidResult || await Inventory() is not ForbidResult)
                throw new Exception("Missing parent permitted");
            request.Headers[ParentAuthorization.Header] = parent;
            if (await Read() is not OkObjectResult { Value: OrganizationSiteOverview result } ||
                result.GlobalId != global || result.CanManageSites ||
                result.Sites is not [{ RegisteredAgents: 5, LastReportAt: null, ReportState: ReportState.Missing,
                    AgentReports: { Missing: 4, Disabled: 1 } } local] || local.Id != site)
                throw new Exception("Wrong site/agent projection for bound organization");
            var publicSummary = JsonSerializer.Serialize(result, json);
            if (await Inventory() is not ForbidResult || publicSummary.Contains("publicUrl") ||
                publicSummary.Contains("mode") || publicSummary.Contains("secret-") || publicSummary.Contains("PC1"))
                throw new Exception("Member received owner fields");
            Write(owner);
            if (await controller.Stations(other.Id, default) is not ForbidResult ||
                await controller.Stations(pc1.Id, default) is not ForbidResult)
                throw new Exception("A shared owner or a guessed ID bypassed the bound parent");

            File.WriteAllText(Path.Combine(folder.FullName, "stations.json"),
                JsonSerializer.Serialize(new[]{org, foreign, other, office, pc1, pc10, disabled, pending, old, second, secondPc, foreignPc, home}
                    .Select(n => new Station(n.Id, n.Name, [n.Kind], n.Enabled)), json));
            using var services = new ServiceCollection().AddSingleton<IHttpClientFactory>(probe).BuildServiceProvider();
            request.HttpContext.RequestServices = services;
            var profiles = new ManagedNetworkController(network, null!, state, boundary, new DevelopmentTeam(state, config), null!) {
                ControllerContext = controller.ControllerContext
            };
            void Store(ManagedNode n, Guid? identity = null)
            {
                var endpoints = new StationEndpoints(options.AuthUrl,"https://orchestra.invalid",null,null,
                    n.PublicUrl,n.ParentId.ToString(),null,"native", ReleasePrivateKey: "fixture-signing-material",
                    GlobalId: n.ParentId.ToString());
                var profile = new StationProfile(n.Name, [new StationCredential(n.Kind,identity ?? n.Id,"fixture-only")],
                    "test-key","",Endpoints:endpoints);
                File.WriteAllText(network.ProfilePath(n.Id),JsonSerializer.Serialize(profile,json));
            }
            Store(owner); Store(office); Store(other);
            Task<IActionResult> Download(Guid id) => profiles.Profile(id);
            if (await Download(global) is not NotFoundResult || await Download(other.Id) is not NotFoundResult ||
                await Download(site) is not FileContentResult file ||
                JsonSerializer.Deserialize<StationProfile>(file.FileContents,json)?.Credentials.Single().IdentityId != site ||
                profiles.Response.Headers.CacheControl != "no-store")
                throw new Exception("Profile scope or no-store boundary failed");
            request.Headers.Remove(ParentAuthorization.Header);
            if (await Download(global) is not FileContentResult || await Download(site) is not NotFoundResult)
                throw new Exception("Unexpected direct profile access");
            request.Headers[ParentAuthorization.Header] = "malformed";
            if (await Download(global) is not StatusCodeResult { StatusCode: 401 })
                throw new Exception("Untrusted parent became a direct request");
            request.Headers[ParentAuthorization.Header] = parent;
            Store(office, other.Id);
            if (await Download(site) is not NotFoundResult) throw new Exception("Wrong credential in profile");
            Store(office);
            stations.SetEnabled(global,false);
            if (await Download(site) is not NotFoundResult || await Inventory() is not ForbidResult)
                throw new Exception("Disabled station registry ignored");
            stations.SetEnabled(global,true);
            Write(owner with {Enabled=false});
            if (await Download(site) is not NotFoundResult) throw new Exception("Disabled parent returned child profile");
            Write(owner,enabled:false);
            if (await Download(site) is not NotFoundResult) throw new Exception("Disabled site returned profile");
            Write(owner);
            probe.AccountStatus = HttpStatusCode.Unauthorized;
            if (await Download(site) is not UnauthorizedResult) throw new Exception("Profile returned after logout");
            probe.AccountStatus = HttpStatusCode.NoContent;
            probe.ParentStatus = HttpStatusCode.ServiceUnavailable;
            if (await Download(site) is not StatusCodeResult {StatusCode:503}) throw new Exception("Offline Auth released profile");
            probe.ParentStatus = HttpStatusCode.NoContent;
            Console.WriteLine("Profile download: current account, bound parent, enabled registrations, matching credentials and no-store passed.");
            void Live(ManagedNode n, char machine, string? error = null)
            {
                var inventory = new AgentPlatformInventory("linux", "x64", 8, "1.2.3");
                if (stations.CheckIn(n.Id, new StationReport([n.Kind], error, Machine: new string(machine, 64),
                    Inventory: inventory)) is not { Enabled: true }) throw new Exception("Check-in failed");
            }
            var last = clock.Now;
            Live(office, 'a');
            Live(old, 'b');
            clock.Now = last.AddSeconds(29);
            if (stations.Observation(site) is null) throw new Exception("Premature expiry");
            Live(pc1, 'c');
            Live(pc10, 'd', "private-error");
            if (stations.CheckIn(pending.Id, new StationReport(["agent"], null, Machine: new string('c',64))) is not { Enabled:false })
                throw new Exception("Rejected machine treated as active");
            clock.Now = last.AddSeconds(30);
            if (stations.Observation(site) is not null || await Read() is not OkObjectResult { Value: OrganizationSiteOverview summary } ||
                !summary.CanManageSites || summary.Sites is not [{ ReportState: ReportState.Stale, Mode: "native",
                    AgentReports: { Current: 1, Issue: 1, Missing: 1, Stale: 1, Disabled: 1 } } row] ||
                row.LastReportAt != last || row.PublicUrl != office.PublicUrl)
                throw new Exception("Inconsistent receipt time or five-way breakdown");
            if (await Inventory() is not OkObjectResult { Value: SiteInventory detail } || detail.SiteId != site ||
                detail.Stations.Length != 5 || detail.Stations.Single(x => x.Id == pc1.Id).Inventory?.ServiceVersion != "1.2.3" ||
                detail.Stations.Single(x => x.Id == pc10.Id).ReportState != ReportState.Issue ||
                detail.Stations.Single(x => x.Id == old.Id) is not { Inventory: null, ReportState: ReportState.Stale })
                throw new Exception("Unexpected station detail or stale inventory");
            var payload = JsonSerializer.Serialize(detail, json);
            if (!payload.Contains("\"reportState\":\"current\"") || payload.Contains("private-") || payload.Contains("secret-") ||
                payload.Contains("machine") || payload.Contains("publicUrl") || payload.Contains("ownerLogin"))
                throw new Exception("Unexpected field or report state on the wire");
            var code = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            var invitation = new ClubInvitation {
                Id = Guid.NewGuid(), Local = site, Hash = Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(code))),
                ValidUntil = DateTimeOffset.UtcNow.AddMinutes(5)
            };
            await state.Data.PutAsync(invitation, default);
            async Task RefuseJoin(int status)
            {
                var join = new ClubJoin(invitation.Id, code, disabled.Machine!, disabled.Name);
                try { await network.EnrollAgent(site, join, default); }
                catch (NodeApiException ex) when (ex.StatusCode == status) { return; }
                throw new Exception("Enrollment bypassed Local health or station revocation");
            }
            await RefuseJoin(409);
            Live(office, 'a', "private-error");
            await RefuseJoin(409);
            Live(office, 'a');
            await RefuseJoin(403);

            // A restart must not turn a recent checkpoint into a live station or an admission grant.
            stations.FlushReceipts();
            var receiptPath = Path.Combine(folder.FullName,"station-receipts.json");
            var checkpoint = File.ReadAllText(receiptPath);
            var receipts = JsonSerializer.Deserialize<Dictionary<Guid,DateTimeOffset>>(checkpoint)!;
            if (receipts.Count != 4 || receipts[site] != clock.Now || receipts[pc1.Id] != last.AddSeconds(29))
                throw new Exception("Invalid receipt projection");
            using (var cold = new StationRegistry(config, options, probe, clock))
            {
                var recovered = new ManagedNetwork(state, config, probe, cold);
                var siteView = recovered.OrganizationSites(global,actor)?.Sites.Single();
                if (siteView is not {ReportState:ReportState.Stale, AgentReports:{Stale:3,Missing:1,Disabled:1}} ||
                    siteView.LastReportAt != clock.Now || cold.Observation(site) is not null ||
                    recovered.OrganizationStations(global, actor, site)!.Stations.Any(s=>s.Inventory!=null))
                    throw new Exception("Checkpoint restored live data");
                var join = new ClubJoin(invitation.Id,code,disabled.Machine!,disabled.Name);
                try { await recovered.EnrollAgent(site,join,default); throw new Exception("Restart granted enrolment"); }
                catch (NodeApiException ex) when (ex.StatusCode==409) { }
            }
            File.WriteAllText(receiptPath,"{");
            using (var invalid = new StationRegistry(config, options, probe, clock))
                if (new ManagedNetwork(state, config, probe, invalid).OrganizationSites(global,actor)?.Sites.Single().ReportState != ReportState.Missing)
                    throw new Exception("Corrupt checkpoint accepted");
            File.WriteAllText(receiptPath,checkpoint);
            Console.WriteLine("Restart: only receipt times restored, inventory hidden, fresh Local report required.");

            stations.SetEnabled(pc1.Id, false);
            stations.SetEnabled(pc1.Id, true);
            using (var again = new StationRegistry(config, options, probe, clock))
                if (new ManagedNetwork(state, config, probe, again).OrganizationStations(global, actor, site)!
                    .Stations.Single(s=>s.Id==pc1.Id).ReportState != ReportState.Missing)
                    throw new Exception("Re-enabled station inherited a checkpoint");
            if (stations.Observation(pc1.Id) != null) throw new Exception("Re-enabling a station revived its inventory");
            Live(pc1, 'c');
            Write(owner, moved:true);
            if (await Inventory() is not OkObjectResult { Value: SiteInventory moved } || moved.Stations.Any(s => s.Id == pc1.Id))
                throw new Exception("Station still visible after transfer");
            Write(owner, enabled:false);
            if (await Inventory() is not ForbidResult) throw new Exception("Disabled site returned inventory");
            // Two sites under one Global and a private station of another organization.
            Write(owner,pair:true);
            Live(second, 'f');
            Live(secondPc, '1');
            Live(foreignPc, '2');
            if (await Read() is not OkObjectResult { Value: OrganizationSiteOverview pair } ||
                pair.Sites.Length != 2 || pair.Sites.Single(s => s.Id == second.Id) is not
                    { RegisteredAgents: 1, ReportState: ReportState.Current, AgentReports.Current: 1 } ||
                await controller.Stations(second.Id,default) is not OkObjectResult { Value: SiteInventory room } ||
                room.Stations.Single().Id != secondPc.Id || await controller.Stations(other.Id,default) is not ForbidResult)
                throw new Exception("Two-site overview, ownership and inventory disagree");
            var graph = network.Topology(actor,false);
            var view = JsonSerializer.Serialize(graph, json);
            if (graph.Any(row => row.Node.Kind == "audit" || row.Node.Id == foreignPc.Id) ||
                graph.Single(row => row.Node.Id == secondPc.Id).Report?.Inventory?.ServiceVersion != "1.2.3" ||
                view.Contains("private-error") || view.Contains("secret-") || view.Contains("fixture-signing-material"))
                throw new Exception("Graph disclosed personal, foreign or untrusted data");
            Write(owner,pair:true,transfer:true);
            if (network.OrganizationStations(global,actor,second.Id)!.Stations.Single(s => s.Id == pc1.Id) is not
                { ReportState: ReportState.Missing, LastReportAt: null, Inventory: null } ||
                network.Topology(actor,false).Single(s => s.Node.Id == pc1.Id).Report is not null)
                throw new Exception("Transferred Agent retained prior site's report");
            Live(pc1, 'c');
            if (network.OrganizationSites(global,actor)!.Sites.Single(s => s.Id == second.Id).AgentReports.Current != 2)
                throw new Exception("New site did not see fresh check-in after transfer");
            Write(owner,pair:true);
            stations.SetEnabled(site,false);
            if (await Inventory() is not ForbidResult || network.CanRead(pc1,actor,false) ||
                network.Topology(actor,false).Any(row => row.Node.ParentId == site) ||
                network.OrganizationSites(global,actor)!.Sites.Single(s => s.Id == site) is not
                    { RegisteredAgents: 0, ReportState: ReportState.Disabled } ||
                network.OrganizationStations(global,actor,second.Id)!.Stations.Single().ReportState != ReportState.Current)
                throw new Exception("Revoked Local leaked station data or affected sibling");
            stations.SetEnabled(site,true);
            Write(org,pair:true);
            probe.OnAccountCheck = () => Write(org with { Members = [] },pair:true);
            if (await Read() is not ForbidResult) throw new Exception("Member removed during validation received site details");
            probe.OnAccountCheck = null;
            Write(owner,pair:true);
            probe.OnAccountCheck = () => stations.SetEnabled(global,false);
            if (await Inventory() is not ForbidResult || network.Topology(actor,false).Any(row => row.Node.Kind == "agent"))
                throw new Exception("Global disabled during validation returned Agent inventory");
            probe.OnAccountCheck = null;
            stations.SetEnabled(global,true);
            Console.WriteLine("Two sites: independent status, transfer, privacy and revocation during approval passed.");

            Write(org with { Members = [] });
            if (await Read() is not ForbidResult) throw new Exception("Revoked member permitted");
            Write(org with {Enabled = false});
            if (await Read() is not ForbidResult) throw new Exception("Disabled organization permitted");
            Write(owner);
            probe.AccountStatus = HttpStatusCode.Unauthorized;
            if (await Read() is not UnauthorizedResult || await Inventory() is not UnauthorizedResult) throw new Exception("Revoked session permitted");
            probe.AccountStatus = HttpStatusCode.NoContent;
            probe.ParentStatus = HttpStatusCode.ServiceUnavailable;
            if (await Read() is not StatusCodeResult { StatusCode: 503 } || await Inventory() is not StatusCodeResult { StatusCode: 503 }) throw new Exception("Parent outage ignored");
            Console.WriteLine("Global and Local: five report states, exact sites, revocation, tenant and session isolation passed.");
        }
        finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); folder.Delete(true); }
    }
}
