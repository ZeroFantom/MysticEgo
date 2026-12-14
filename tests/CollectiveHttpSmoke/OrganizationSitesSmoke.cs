using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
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
                return Task.FromResult(new HttpResponseMessage(AccountStatus));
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
            var stations = new StationRegistry(config, options, probe, clock);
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
            void Write(ManagedNode current, bool enabled = true, bool moved = false) =>
                File.WriteAllText(Path.Combine(registry.FullName, "nodes.json"), JsonSerializer.Serialize(new[] {
                    current, foreign, office with { Enabled = enabled }, other, moved ? pc1 with { ParentId = other.Id } : pc1,
                    pc10, disabled, pending, old, Node(Guid.NewGuid(), "audit", site) with { Name = "secret-home" },
                    Node(Guid.NewGuid(), "agent", other.Id) with { Name = "secret-foreign" }
                }, json));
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
                JsonSerializer.Serialize(new[]{office, pc1, pc10, disabled, pending, old}
                    .Select(n => new Station(n.Id, n.Name, [n.Kind], n.Enabled)), json));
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

            stations.SetEnabled(pc1.Id, false);
            stations.SetEnabled(pc1.Id, true);
            if (stations.Observation(pc1.Id) != null) throw new Exception("Re-enabling a station revived its inventory");
            Live(pc1, 'c');
            Write(owner, moved:true);
            if (await Inventory() is not OkObjectResult { Value: SiteInventory moved } || moved.Stations.Any(s => s.Id == pc1.Id))
                throw new Exception("Station still visible after transfer");
            Write(owner, enabled:false);
            if (await Inventory() is not ForbidResult) throw new Exception("Disabled site returned inventory");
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
