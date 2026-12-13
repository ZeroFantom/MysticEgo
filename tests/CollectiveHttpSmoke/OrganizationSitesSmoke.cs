using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using MysticEgo.Api.Orchestra;
using MysticEgo.Api.Orchestra.Controllers;
using MysticEgo.Distributed;

internal static class OrganizationSitesSmoke
{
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
            var network = new ManagedNetwork(new NodeState(options), config, probe, new StationRegistry(config, options, probe));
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
            void Write(ManagedNode current) => File.WriteAllText(Path.Combine(registry.FullName, "nodes.json"),
                JsonSerializer.Serialize(new[] {current, foreign, Node(site,"local",global), Node(Guid.NewGuid(),"agent",site),
                    Node(Guid.NewGuid(),"audit",site), Node(Guid.NewGuid(),"local",foreign.Id)}, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
            Write(org);

            async Task<IActionResult> Read() => await controller.Get(default);
            if (await Read() is not ForbidResult) throw new Exception("Missing parent permitted");
            request.Headers[ParentAuthorization.Header] = parent;
            if (await Read() is not OkObjectResult { Value: OrganizationSiteOverview result } ||
                result.Sites is not [{ RegisteredAgents: 1, LastReportAt: null } local] || local.Id != site)
                throw new Exception("Wrong site/agent projection for bound organization");
            Write(org with { Members = [], OwnerId = actor });
            if (await Read() is not OkObjectResult) throw new Exception("Owner denied");
            Write(org with { Members = [] });
            if (await Read() is not ForbidResult) throw new Exception("Revoked member permitted");
            Write(org with {Enabled = false});
            if (await Read() is not ForbidResult) throw new Exception("Disabled organization permitted");
            Write(org);
            probe.AccountStatus = HttpStatusCode.Unauthorized;
            if (await Read() is not UnauthorizedResult) throw new Exception("Revoked session permitted");
            probe.AccountStatus = HttpStatusCode.NoContent;
            probe.ParentStatus = HttpStatusCode.ServiceUnavailable;
            if (await Read() is not StatusCodeResult { StatusCode: 503 }) throw new Exception("Parent outage ignored");
            Console.WriteLine("Global site overview: tenant, role, session and device isolation passed.");
        }
        finally { folder.Delete(true); }
    }
}
