// Real HTTP binding and ZIP generation on loopback, synthetic Local and upstream identity only.
using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using MysticEgo.Api.Local.Controllers;
using MysticEgo.Distributed;

var root = Directory.CreateTempSubdirectory("club-distribution-");
try
{
    foreach (var path in new[] { "agent-desktop", "AgentDesktop.cmd", "runtime/electron/electron.exe",
        "runtime/electron-linux/electron", "desktop/station/download-check.mjs", "runtime/app/web/audit/index.html",
        "runtime/app/web/agent/index.html" })
    {
        var file = Path.Combine(root.FullName, path);
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllText(file, "fixture");
    }
    var builder = WebApplication.CreateBuilder();
    builder.WebHost.UseUrls("http://127.0.0.1:0");
    builder.Logging.ClearProviders();
    builder.Configuration["Managed:PackageRoot"] = root.FullName;
    var id = Guid.NewGuid();
    var node = new NodeOptions { Managed = true, Kind = NodeKind.Local, NodeId = id.ToString(), IdentityId = id.ToString(),
        DataPath = Path.Combine(root.FullName, "local.db"), IdentitySecret = "test-only",
        AuthUrl = "https://auth.invalid", OrchestraUrl = "https://orchestra.invalid" };
    using var upstream = new Upstream(id);
    builder.Services.AddSingleton(node);
    builder.Services.AddSingleton<IHttpClientFactory>(upstream);
    builder.Services.AddSingleton<IdentityTokenSource>();
    builder.Services.AddSingleton<INodeAccessPolicy, NodeAccessPolicy>();
    builder.Services.AddSingleton<NodeState>();
    builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer();
    builder.Services.AddControllers().AddApplicationPart(typeof(ClubDeploymentController).Assembly);
    await using var app = builder.Build();
    app.UseAuthentication();
    app.Use(async (ctx, next) =>
    {
        if (ctx.Request.Headers.Authorization.ToString() is "Bearer owner" or "Bearer member")
        {
            var user = new ClaimsIdentity([new Claim("permission", "node.read")], "fixture");
            if (ctx.Request.Headers.Authorization.ToString() == "Bearer owner") user.AddClaim(new("permission", "node.write"));
            ctx.User = new ClaimsPrincipal(user);
        }
        await next();
    });
    app.UseAuthorization();
    app.MapControllers();
    await app.StartAsync();
    using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/api/v1/club/distribution/") };
    using (var denied = await client.PostAsync("assignment", null))
        if (denied.StatusCode != HttpStatusCode.Unauthorized) throw new Exception("Missing account accepted");
    client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "member");
    using (var denied = await client.PostAsync("assignment", null))
        if (denied.StatusCode != HttpStatusCode.Forbidden) throw new Exception("Read-only account accepted");
    client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "owner");
    foreach (var invalid in new object[] {
        new {cs2=new[]{"Setup"}, dota2=Array.Empty<string>()}, new {cs2=new[]{"bad/path"},dota2=new[]{"test"}},
        new {cs2=new[]{"Name_One","name one"},dota2=new[]{"test"}}, new {cs2=new[]{"name.*"},dota2=new[]{"test"}},
        new {cs2=new[]{"abcd"},dota2=Enumerable.Range(1,33).Select(i=>"Name"+i)}, new {cs2=new[]{"test"}},
        new {cs2=new[]{"abcd"},dota2=new[]{"hint"},url="https://invalid.test/"} })
    {
        using var rejected = await client.PostAsJsonAsync("assignment", invalid);
        if (rejected.StatusCode != HttpStatusCode.BadRequest) throw new Exception("Invalid hints accepted");
    }
    if (upstream.Calls != 0) throw new Exception("Unapproved request reached Orchestra");
    using var blank = await client.PostAsync("assignment", null);
    blank.EnsureSuccessStatusCode();
    var original = await blank.Content.ReadFromJsonAsync<JsonElement>();
    if (original.TryGetProperty("downloadNames", out _)) throw new Exception("Old invitation format changed");
    foreach (var path in new[] { "assignment", "linux", "windows" })
    {
        using var response = await client.PostAsJsonAsync(path, new { cs2=new[]{"Пример 1"}, dota2=new[]{"Sample-2"} });
        response.EnsureSuccessStatusCode();
        await using var input = new MemoryStream(await response.Content.ReadAsByteArrayAsync());
        using var zip = path == "assignment" ? null : new ZipArchive(input);
        if (zip != null && (zip.GetEntry("desktop/station/download-check.mjs") is null ||
            zip.Entries.Any(e=>e.FullName.StartsWith("runtime/app/web/")))) throw new Exception("Wrong desktop payload");
        await using var jsonStream = zip?.GetEntry("club-assignment.json")?.Open() ?? input;
        var kit = await JsonSerializer.DeserializeAsync<JsonElement>(jsonStream);
        if (kit.GetProperty("localId").GetGuid()!=id || kit.GetProperty("code").GetString()!="fixture" ||
            kit.GetProperty("downloadNames").GetProperty("cs2")[0].GetString()!="Пример 1" ||
            kit.GetProperty("downloadNames").GetProperty("dota2")[0].GetString()!="Sample-2")
            throw new Exception("Invitation failed round trip");
    }
    Console.WriteLine("PASS Local distribution: owner, legacy POST, validation, private names, Windows/Linux ZIP");
}
finally
{
    Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
    root.Delete(true);
}

sealed class Upstream(Guid id) : HttpMessageHandler, IHttpClientFactory
{
    public int Calls;
    public HttpClient CreateClient(string name) => new(this, false);
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        Calls++;
        var response = new HttpResponseMessage(HttpStatusCode.OK) { RequestMessage = request };
        if (request.RequestUri!.AbsoluteUri == "https://auth.invalid/api/identities/token")
            response.Content = JsonContent.Create(new {identityId=id,accessToken="parent",kind="local",expiresAt=DateTimeOffset.UtcNow.AddMinutes(5)});
        else if (request.RequestUri.AbsoluteUri == "https://orchestra.invalid/api/v1/managed/club/assignment" &&
            request.Content is null && request.Headers.GetValues("X-Mystic-Parent").Single()=="parent" &&
            request.Headers.Authorization?.Parameter=="owner")
            response.Content = JsonContent.Create(new {localId=id,code="fixture"});
        else throw new Exception("Unexpected relay");
        return Task.FromResult(response);
    }
}
