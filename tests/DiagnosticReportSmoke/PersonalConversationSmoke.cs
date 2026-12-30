using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;
using Models.Commands.Mcp;
using MysticEgo.Distributed;

internal static class PersonalConversationSmoke
{
    private const string History = "/api/v1/assistant/workbench/history";
    private const string Chat = "/api/v1/assistant/workbench/chat";
    private const string Prompt = "synthetic-personal-question";
    private const string Answer = "synthetic-personal-answer";

    private static void Check(bool success, string reason)
    {
        if (!success) throw new InvalidOperationException("Personal conversation: " + reason);
    }

    private sealed class WorkbenchOnly : ControllerFeatureProvider
    {
        protected override bool IsController(TypeInfo typeInfo) => typeInfo.AsType() == typeof(AssistantWorkbenchController);
    }

    private sealed class LogProbe : ILoggerProvider, ILogger
    {
        private int _events, _private;
        internal bool Safe => Volatile.Read(ref _events) > 0 && Volatile.Read(ref _private) == 0;
        public ILogger CreateLogger(string categoryName) => this;
        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Information;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public void Dispose() { }

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            Interlocked.Increment(ref _events);
            var text = formatter(state, exception) + exception;
            if (text.Contains(Prompt) || text.Contains(Answer)) Interlocked.Exchange(ref _private, 1);
        }
    }

    private sealed class Auth : HttpMessageHandler
    {
        internal string? Revoked;
        internal int Calls;
        internal int StatusCalls;
        internal int FailOn;
        internal bool Untrusted;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if (request.RequestUri?.GetLeftPart(UriPartial.Authority) != "https://auth.example.invalid") Untrusted = true;
            Check(request.Method == HttpMethod.Get && request.Headers.Authorization?.Scheme == "Bearer" &&
                request.Content is null && !request.Headers.Contains("Cookie"), "unexpected Auth request");
            if (request.RequestUri!.AbsolutePath == "/api/auth/sessions/current")
            {
                Interlocked.Increment(ref StatusCalls);
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
            }
            Check(request.RequestUri.AbsolutePath == "/api/auth/sessions/validate" &&
                request.Headers.CacheControl?.NoStore == true, "wrong validation endpoint or cacheable Auth call");
            var unavailable = Interlocked.Increment(ref Calls) == FailOn;
            var revoked = request.Headers.Authorization?.Parameter == Revoked;
            var result = new HttpResponseMessage(unavailable ? HttpStatusCode.TooManyRequests :
                revoked ? HttpStatusCode.Unauthorized : HttpStatusCode.NoContent) { RequestMessage = request };
            if (unavailable) result.Headers.RetryAfter = new(TimeSpan.FromSeconds(7));
            return Task.FromResult(result);
        }
    }

    private sealed class Model : HttpMessageHandler
    {
        internal Func<CancellationToken, Task>? DuringGeneration;
        internal int Calls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (request.RequestUri?.AbsolutePath == "/api/v1/models" && request.Method == HttpMethod.Get)
                return new(HttpStatusCode.OK) { Content = JsonContent.Create(new { models = new[] {
                    new { type = "llm", key = "qwen/qwen3-8b", loaded_instances = new[] { new { id = "fixture" } } }
                } }) };
            Check(request.RequestUri?.AbsolutePath == "/v1/chat/completions" && request.Method == HttpMethod.Post,
                "unexpected model endpoint");
            var input = await request.Content!.ReadFromJsonAsync<JsonElement>(ct);
            Check(!input.TryGetProperty("tools", out _) && input.GetRawText().Contains(Prompt),
                "personal model requested device access");
            Interlocked.Increment(ref Calls);
            if (DuringGeneration is not null) await DuringGeneration(ct);
            return new(HttpStatusCode.OK) { Content = JsonContent.Create(new { choices = new[] {
                new { message = new { content = Answer } }
            } }) };
        }
    }

    internal static async Task RunAsync()
    {
        var temp = Directory.CreateTempSubdirectory("personal-conversation-");
        try
        {
            await ExerciseHttp(Path.Combine(temp.FullName, "node.db"), false);
            await ExerciseHttp(Path.Combine(temp.FullName, "pilot.db"), true);
            CheckAuditOwner();
            await CheckMcp();
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            temp.Delete(true);
        }
        Console.WriteLine("PASS: personal conversation routes, owner isolation, revocation during generation, Auth failure and MCP denial");
    }

    private static async Task ExerciseHttp(string database, bool pilot)
    {
        var node = new NodeOptions { Kind = NodeKind.Orchestra, AuthUrl = "https://auth.example.invalid", DataPath = database };
        var secret = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var signing = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)), SecurityAlgorithms.HmacSha256);
        // Auth emits both sub and NameIdentifier. The default inbound mapping can expose both under the same key.
        string Token(Guid owner, string? use = null, Guid? also = null, string role = "member", bool session = true)
        {
            var claims = new List<Claim> { new("sub", owner.ToString()), new(ClaimTypes.NameIdentifier, (also ?? owner).ToString()),
                new(ClaimTypes.Name, "fixture-owner"), new(ClaimTypes.Role, role) };
            if (session) claims.Add(new("mystic_session", Guid.NewGuid().ToString()));
            if (use is not null) claims.Add(new("token_use", use));
            return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken("MysticEgo", "MysticEgo.Clients",
                claims, expires: DateTime.UtcNow.AddMinutes(5), signingCredentials: signing));
        }

        using var auth = new Auth();
        using var model = new Model();
        var builder = WebApplication.CreateBuilder();
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection();
        using var logs = new LogProbe();
        builder.Logging.ClearProviders().AddProvider(logs);
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Configuration["Authorization:Jwt:SecretKey"] = secret;
        NodeSecurity.AddSecurity(builder, node);
        builder.Services.AddSingleton(node).AddSingleton<NodeState>().AddLocalAssistant();
        builder.Services.AddHttpClient<ILmStudioClient, LmStudioHttpClient>().ConfigurePrimaryHttpMessageHandler(() => model);
        builder.Services.AddHttpClient("mysticego-logged-api").ConfigurePrimaryHttpMessageHandler(() => auth);
        builder.Services.AddHttpClient("mysticego-live-session").ConfigurePrimaryHttpMessageHandler(() => auth);
        builder.Services.AddControllers().ConfigureApplicationPartManager(parts =>
        {
            parts.ApplicationParts.Clear();
            parts.ApplicationParts.Add(new AssemblyPart(typeof(AssistantWorkbenchController).Assembly));
            parts.FeatureProviders.Clear();
            parts.FeatureProviders.Add(new WorkbenchOnly());
        });
        await using var app = builder.Build();
        app.UseRouting();
        app.UseAuthentication();
        app.UseLiveAccountBoundary(LiveAccountSession.Endpoint(node.AuthUrl), personalConversationOnly: !pilot);
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        CheckRoutes(app.Services.GetRequiredService<EndpointDataSource>());
        using var client = new HttpClient(new HttpClientHandler { UseProxy = false, UseCookies = false, AllowAutoRedirect = false })
            { BaseAddress = new Uri(app.Urls.Single()), Timeout = TimeSpan.FromSeconds(10) };

        async Task<string> Request(HttpMethod method, string token, HttpStatusCode expected)
        {
            using var request = new HttpRequestMessage(method, method == HttpMethod.Post ? Chat : History);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            if (method == HttpMethod.Post) request.Content = JsonContent.Create(new LmChatRequest(Prompt, null));
            var before = (auth.StatusCalls, auth.Calls);
            using var response = await client.SendAsync(request);
            if (response.IsSuccessStatusCode)
                Check(auth.StatusCalls == before.StatusCalls + 1 && auth.Calls == before.Calls + (method == HttpMethod.Post ? 4 : 2),
                    "unexpected Auth request count");
            Check(response.StatusCode == expected, $"{method}: got {(int)response.StatusCode}, expected {(int)expected}");
            Check(response.Headers.CacheControl?.NoStore == true, "response could be cached");
            if (expected == HttpStatusCode.ServiceUnavailable)
            {
                Check(response.Headers.RetryAfter?.Delta == TimeSpan.FromSeconds(7), "missing validation backoff");
                Check(auth.Calls == auth.FailOn, "validation retried after rate limit");
            }
            else Check(response.Headers.RetryAfter is null, "unexpected validation backoff");
            var body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
                Check(!body.Contains(Prompt) && !body.Contains(Answer) && !body.Contains(token), "private response on failure");
            return body;
        }

        var owner = Guid.NewGuid();
        var desktop = Token(owner);
        var phone = Token(owner, "account");
        var stranger = Token(Guid.NewGuid(), role: "system.developer");
        var state = app.Services.GetRequiredService<NodeState>();
        try
        {
            await app.Services.GetRequiredService<AssistantConversations>().Read(owner, default);
            throw new InvalidOperationException("Orchestra exposed history without the request boundary");
        }
        catch (AssistantApiException e) when (e.StatusCode == 401) { }

        // Hold the model while the second device tries to clear the same conversation.
        var stale = Token(owner);
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        model.DuringGeneration = ct => { started.TrySetResult(); return resume.Task.WaitAsync(ct); };
        var pending = Request(HttpMethod.Post, stale, HttpStatusCode.Unauthorized);
        try
        {
            await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
            await Request(HttpMethod.Delete, phone, HttpStatusCode.Conflict);
            await Request(HttpMethod.Delete, Token(owner, also: Guid.NewGuid()), HttpStatusCode.Unauthorized);
            auth.Revoked = stale;
        }
        finally { resume.TrySetResult(); }
        await pending;
        Check(model.Calls == 1 && await state.Data.GetAsync<AssistantConversation>(owner) is null,
            "revocation inside model call must discard answer before persistence");
        await Request(HttpMethod.Get, stale, HttpStatusCode.Unauthorized);
        foreach (var replaceBearer in new[] { false, true })
        {
            model.DuringGeneration = _ =>
            {
                var request = app.Services.GetRequiredService<Microsoft.AspNetCore.Http.IHttpContextAccessor>().HttpContext!;
                if (replaceBearer) request.Request.Headers.Authorization = "Bearer " + phone;
                else ((ClaimsIdentity)request.User.Identity!).AddClaim(new(ClaimTypes.Role, "system.developer"));
                return Task.CompletedTask;
            };
            await Request(HttpMethod.Post, desktop, HttpStatusCode.Unauthorized);
            Check(await state.Data.GetAsync<AssistantConversation>(owner) is null, "changed privilege or bearer persisted a reply");
        }
        model.DuringGeneration = null;
        await Request(HttpMethod.Post, phone, HttpStatusCode.OK);
        var saved = await Request(HttpMethod.Get, desktop, HttpStatusCode.OK);
        Check(saved.Contains(Prompt) && saved.Contains(Answer), "phone and PC did not share one owner history");
        Check(await Request(HttpMethod.Get, stranger, HttpStatusCode.OK) == "[]", "developer could read a different owner");
        await Request(HttpMethod.Delete, stranger, HttpStatusCode.NoContent);
        var accepted = model.Calls;
        foreach (var method in new[] { HttpMethod.Get, HttpMethod.Post, HttpMethod.Delete })
        {
            var before = (auth.StatusCalls, auth.Calls);
            await Request(method, Token(owner, session: false), HttpStatusCode.Unauthorized);
            foreach (var kind in new[] { "service", "device", "workload" })
                await Request(method, Token(owner, kind), HttpStatusCode.Unauthorized);
            await Request(method, Token(owner, also: Guid.NewGuid()), HttpStatusCode.Unauthorized);
            Check(before == (auth.StatusCalls, auth.Calls), "invalid callers generated Auth traffic");
            auth.FailOn = auth.Calls + 2;
            await Request(method, desktop, HttpStatusCode.ServiceUnavailable);
        }
        Check(model.Calls == accepted, "stale history reached the model");
        await Request(HttpMethod.Get, stale, HttpStatusCode.Unauthorized);
        Check(await Request(HttpMethod.Get, phone, HttpStatusCode.OK) == saved, "denied change affected owner history");
        auth.FailOn = auth.Calls + 3;
        await Request(HttpMethod.Post, desktop, HttpStatusCode.ServiceUnavailable);
        Check(await Request(HttpMethod.Get, phone, HttpStatusCode.OK) == saved, "Auth outage before commit persisted a reply");
        auth.FailOn = auth.Calls + 4;
        await Request(HttpMethod.Post, desktop, HttpStatusCode.ServiceUnavailable);
        Check((await state.Data.GetAsync<AssistantConversation>(owner))?.Messages.Length == 4,
            "final response check must not roll back a completed database commit");
        await Request(HttpMethod.Delete, phone, HttpStatusCode.NoContent);
        Check(await Request(HttpMethod.Get, desktop, HttpStatusCode.OK) == "[]", "clear did not reach other session");
        Check(!state.Audit.Any(entry => JsonSerializer.Serialize(entry).Contains(Prompt) || JsonSerializer.Serialize(entry).Contains(Answer)),
            "conversation copied to infrastructure events");

        node.AuthUrl = "http://auth.example.invalid";
        await Request(HttpMethod.Get, desktop, HttpStatusCode.Unauthorized);
        Check(!auth.Untrusted, "account bearer sent to untrusted Auth origin");
        await app.StopAsync();
        Check(logs.Safe, "no application logs checked or private content captured by an application logger");
    }

    private static void CheckRoutes(EndpointDataSource endpoints)
    {
        var routes = new HashSet<string>();
        var separate = new HashSet<string>();
        foreach (var endpoint in endpoints.Endpoints.OfType<RouteEndpoint>())
        {
            Check(endpoint.Metadata.GetMetadata<IAuthorizeData>()?.Policy == "operator" &&
                endpoint.Metadata.GetMetadata<IAllowAnonymous>() is null, "unprotected conversation route");
            var inventory = endpoint.Metadata.GetMetadata<PersonalConversationAttribute>() is null ? separate : routes;
            foreach (var method in endpoint.Metadata.GetRequiredMetadata<IHttpMethodMetadata>().HttpMethods)
                Check(inventory.Add(method + " /" + endpoint.RoutePattern.RawText!.TrimStart('/')), "duplicate route");
        }
        Check(routes.SetEquals(["GET " + History, "DELETE " + History, "POST " + Chat]), "unexpected personal REST surface");
        Check(separate.SetEquals([
            "GET /api/v1/assistant/mobile/providers", "POST /api/v1/assistant/mobile/cloud", "POST /api/v1/assistant/mobile/speech",
            "GET /api/v1/assistant/workbench", "POST /api/v1/assistant/workbench/propose",
            "POST /api/v1/assistant/workbench/proposals/{id:guid}/confirm", "GET /api/v1/assistant/persona",
            "PUT /api/v1/assistant/persona", "POST /api/v1/assistant/persona/generate", "POST /api/v1/assistant/polish"
        ]), "new or removed workbench endpoint needs an explicit classification");
    }

    private static void CheckAuditOwner()
    {
        const string variable = "MYSTICEGO_AGENT_OWNER_USER";
        var previous = Environment.GetEnvironmentVariable(variable);
        try
        {
            Environment.SetEnvironmentVariable(variable, "fixture-owner");
            var access = new AssistantAccessPolicy(new NodeOptions { Kind = NodeKind.AuditOrchestra });
            var owner = new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString());
            var name = new Claim(ClaimTypes.Name, "fixture-owner");
            var sid = new Claim("mystic_session", Guid.NewGuid().ToString());
            string? Actor(params Claim[] claims) => access.ResolveOwner(new ClaimsPrincipal(new ClaimsIdentity(claims, "fixture")));
            Check(Actor(owner, name, sid, new("sub", owner.Value)) == name.Value, "configured Audit owner denied");
            Check(Actor(owner, name, sid, new("sub", Guid.NewGuid().ToString())) is null &&
                Actor(owner, name, sid, new("token_use", "service")) is null &&
                Actor(owner, name, sid, new("token_use", "device")) is null && Actor(owner, name) is null &&
                Actor(owner, new(ClaimTypes.Name, "other"), sid, new(ClaimTypes.Role, "system.developer")) is null,
                "service, missing session, conflicting owner or developer granted Audit access");
        }
        finally { Environment.SetEnvironmentVariable(variable, previous); }
    }

    private sealed class Dispatcher : IMcpDispatcher
    {
        public Task<JsonRpcResponse> DispatchAsync(JsonRpcRequest request, CancellationToken ct = default) =>
            Task.FromResult(new JsonRpcResponse { Id = request.Id, Result = new McpListToolsResult
                { Tools = [new McpToolDescriptor { Name = "assistant.history" }, new McpToolDescriptor { Name = "system.info" }] } });
    }

    private static async Task CheckMcp()
    {
        foreach (var kind in Enum.GetValues<NodeKind>())
        {
            var service = new DiagnosticMcpService(new Dispatcher(), null!, null!, null!, new NodeOptions { Kind = kind },
                null!, null!, null!);
            var result = await service.Dispatch(new JsonRpcRequest { Id = JsonSerializer.SerializeToElement(1), Method = "tools/list" },
                "fixture-owner", false, default);
            var allowed = new HashSet<string> { "node.status", "auth.credential_policy" };
            if (kind is NodeKind.Agent or NodeKind.Local) allowed.Add("club.info");
            if (kind is not (NodeKind.Agent or NodeKind.AuditOrchestra)) allowed.Add("system.info");
            Check(result.Result is McpListToolsResult list && allowed.SetEquals(list.Tools.Select(tool => tool.Name)),
                "unexpected diagnostic MCP inventory");
            foreach (var name in new[] { "assistant.history", "assistant.chat", "knowledge.read", "obsidian.export" })
            {
                var response = await service.Dispatch(new JsonRpcRequest { Id = JsonSerializer.SerializeToElement(2),
                    Method = "tools/call", Params = JsonSerializer.SerializeToElement(new { name, arguments = new { } })
                }, "fixture-owner", false, default);
                Check(response.Result is McpCallToolResult { IsError: true }, "hidden tool invoked directly");
            }
        }
    }
}
