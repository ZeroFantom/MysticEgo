using System.Net;
using System.Net.Http.Json;
using MysticEgo.Distributed;

internal static class ClubSourceSmoke
{
    private sealed class Probe : HttpMessageHandler, IHttpClientFactory
    {
        public object? Local;
        public object? Global;
        public List<string> Calls { get; } = [];
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var uri = request.RequestUri!;
            if (uri.AbsolutePath != "/health/live") throw new Exception("Unexpected club probe");
            Calls.Add(uri.Host);
            var value = uri.Host switch {
                "local.invalid" => Local, "global.invalid" => Global,
                _ => throw new Exception("Unexpected host")
            };
            return Task.FromResult(value is null ? new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
                : new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(value) });
        }
    }

    public static async Task RunAsync()
    {
        var node = new NodeOptions {
            Managed = true, Kind = NodeKind.Agent,
            LocalId = Guid.NewGuid().ToString(), LocalUrl = "https://local.invalid",
            GlobalId = Guid.NewGuid().ToString(), GlobalUrl = "https://global.invalid"
        };
        using var probe = new Probe { Local = new { node = node.LocalId }, Global = new { node = node.GlobalId } };
        if (await ClubLan.ClubSource(node, probe, default) != "local" || probe.Calls is not ["local.invalid"])
            throw new Exception("Local should take precedence");
        foreach (var reply in new object?[] { null, new { node = Guid.NewGuid() }, new { node = 42 }, "invalid" })
        {
            probe.Local = reply;
            if (await ClubLan.ClubSource(node, probe, default) != "global" || !await ClubLan.ClubPresent(node, probe, default))
                throw new Exception("Global fallback mislabeled or guest policy changed");
        }
        probe.Global = new { node = node.LocalId };
        if (await ClubLan.ClubSource(node, probe, default) is not null || await ClubLan.ClubPresent(node, probe, default))
            throw new Exception("Wrong Global counted as present");
        probe.Calls.Clear();
        node.Kind = NodeKind.AuditOrchestra;
        if (await ClubLan.ClubSource(node, probe, default) is not null || probe.Calls.Count > 0)
            throw new Exception("Personal node issued a club probe");
        Console.WriteLine("PASS: verified Local, Global fallback, wrong identity and personal isolation");
    }
}
