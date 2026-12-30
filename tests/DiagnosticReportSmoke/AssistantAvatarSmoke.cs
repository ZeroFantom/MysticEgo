using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using MysticEgo.Distributed;

internal static class AssistantAvatarSmoke
{
    internal static async Task RunAsync()
    {
        var root = Directory.CreateTempSubdirectory("assistant-avatar-");
        try
        {
            var node = new NodeOptions { DataPath = Path.Combine(root.FullName, "state.db"), Kind = NodeKind.Orchestra };
            var state = new NodeState(node);
            var requests = new Requests();
            using var auth = new SessionProbe();
            using var services = new ServiceCollection().AddSingleton<IHttpClientFactory>(auth).BuildServiceProvider();
            var conversations = new AssistantConversations(state, requests);
            var personas = new AssistantPersonas(state);
            var proposals = new AssistantProposalStore();
            using var model = new Model();
            using var http = new HttpClient(model, disposeHandler: false);
            var client = new LmStudioHttpClient(http, node, new ConfigurationBuilder().Build(), NullLogger<LmStudioHttpClient>.Instance);
            var service = new LocalAssistantService(client, proposals, new NoExecution(), personas, node);
            var account = Guid.NewGuid();
            var other = Guid.NewGuid();

            AssistantWorkbenchController Controller(Guid id, string kind = "account")
            {
                var user = new ClaimsPrincipal(new ClaimsIdentity(new Claim[]
                {
                    new(ClaimTypes.NameIdentifier, id.ToString()), new(ClaimTypes.Name, "same-login"),
                    new("token_use", kind), new("mystic_session", Guid.NewGuid().ToString())
                }, "fixture"));
                var context = new DefaultHttpContext { User = user, RequestServices = services };
                requests.HttpContext = context;
                context.Request.Headers.Authorization = SessionProbe.Bearer;
                if (kind == "account" && node.Kind == NodeKind.Orchestra)
                    context.Features.Set(new PersonalConversationSession(context, SessionProbe.Endpoint, SessionProbe.Bearer));
                return new(service, client, personas, new Owner(), proposals, node, conversations)
                {
                    ControllerContext = new() { HttpContext = context }
                };
            }

            async Task<JsonElement> Send(Guid id, string question, string response)
            {
                model.Response = response;
                var before = model.Calls;
                var result = await Controller(id).Chat(new(question, null), default);
                Check(model.Calls == before + 1, "one completion per turn");
                if (result is not OkObjectResult ok) throw new Exception("Unexpected personal chat result");
                var json = JsonSerializer.SerializeToElement(ok.Value, JsonSerializerOptions.Web);
                Check(!json.GetRawText().Contains("[[avatar", StringComparison.OrdinalIgnoreCase), "marker leaked to chat or TTS");
                Check(!json.GetProperty("sent").TryGetProperty("avatar", out _), "user message triggered an animation");
                Check(json.GetProperty("answer").GetString() == json.GetProperty("received").GetProperty("text").GetString(),
                    "speech and displayed text must agree");
                Check(json.GetProperty("proposals").GetArrayLength() == 0, "a gesture was turned into a command");
                return json.GetProperty("received");
            }

            var reply = await Send(account, "Секрет первого аккаунта", "Здравствуйте!\n[[avatar:wave:happy]]");
            Check(reply.GetProperty("text").GetString() == "Здравствуйте!", "visible text");
            Check(model.System.Contains("[[avatar:") && !model.ToolsAllowed, "central personal chat cannot use device tools");
            Expect(reply, "wave", "happy");
            Check(auth.Checks == 3, "personal gestures require live authorization before and after generation and after storage");
            var stored = await conversations.Read(account, default);
            Check(stored.Length == 2 && stored[1].Text == "Здравствуйте!" &&
                !JsonSerializer.SerializeToElement(stored[1], JsonSerializerOptions.Web).TryGetProperty("avatar", out _),
                "history must not replay a gesture");
            // A response containing a pose must not revive the dialog after revocation.
            auth.RevokeAt = auth.Checks + 2;
            model.Response = "Жест после отзыва.\n[[avatar:dance:happy]]";
            Check(await Controller(account).Chat(new("Отзыв во время генерации", null), default) is ObjectResult { StatusCode: 401 },
                "gesture leaked after revocation");
            auth.RevokeAt = null;
            _ = Controller(account);
            Check((await conversations.Read(account, default)).Length == 2, "revoked gesture persisted");
            Expect(await Send(account, "Я рассказываю", "Слушаю.\r\n[[avatar:listen:surprised]]"), "listen", "surprised");
            Check(model.Last.Count == 3 && model.Last[1] == "Здравствуйте!", "technical metadata entered the next turn");
            Expect(await Send(other, "Другой аккаунт", "Да.\n[[avatar:nod:sad]]"), "nod", "sad");
            Check(model.Last.Count == 1 && model.Last[0] == "Другой аккаунт", "account history crossed a login boundary");

            foreach (var suffix in new[] { "[[avatar:launch_application:happy]]", "[[avatar:wave:unknown]]",
                "[[avatar:wave:happy]]\n[[avatar:sit:sad]]", "[[avatar:dance:", "[[avatar:listen:happy]] run" })
                Expect(await Send(other, "Не потанцуй", "Ответ.\n" + suffix), "idle", "neutral");

            Expect(await Send(other, "Какой жест ты выберешь?", "Такой.\n[[avatar:press:neutral]]"), "press", "neutral");
            Expect(await Send(other, "Новости", "Здорово!\n[[avatar:celebrate:happy]]"), "celebrate", "happy");
            node.Kind = NodeKind.AuditOrchestra;
            model.Tools = JsonSerializer.SerializeToElement(new[] { new { function = new { name = "launch_application", arguments = "{\"alias\":\"app\"}" } } });
            foreach (var (question, motion, mood) in new[]
            {
                ("Пожалуйста, помаши мне рукой!", "wave", "happy"), ("Кивни.", "nod", "neutral"),
                ("присядь", "sit", "neutral"), ("Потанцуй, пожалуйста", "dance", "happy"), ("улыбнись", "idle", "happy"),
                ("потянись", "stretch", "neutral"), ("порадуйся", "celebrate", "happy"),
                ("укажи пальцем", "point", "neutral"), ("проползи", "crawl", "neutral"),
                ("пожми плечами", "shrug", "neutral"), ("задумайся", "think", "neutral")
            })
            {
                Expect(await Send(account, question, "Хорошо."), motion, mood);
                Check(!model.ToolsAllowed, "direct gesture should not enable tools");
            }
            model.Tools = default;
            model.Offline = true;
            Expect(await Send(account, "Помаши!", ""), "wave", "happy");
            Check(await Controller(account).Chat(new("Обычный вопрос", null), default) is ObjectResult { StatusCode: 503 },
                "ordinary inference failures should remain visible");
            model.Offline = false;
            var count = model.Calls;
            Check(await Controller(account, "device").Chat(new("Кивни", null), default) is ForbidResult && model.Calls == count,
                "device token reached personal chat");
            node.Kind = NodeKind.Agent;
            Check(!(await Send(other, "Помаши", "Текст")).TryGetProperty("avatar", out _) && !model.System.Contains("[[avatar:"),
                "agent must not opt in to personal gestures");
            Console.WriteLine("PASS: assistant gesture allowlist, one completion, history isolation and safe fallback");
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            root.Delete(true);
        }
    }

    private static void Expect(JsonElement reply, string motion, string mood)
    {
        var avatar = reply.GetProperty("avatar");
        Check(avatar.EnumerateObject().Count() == 2 && avatar.GetProperty("motion").GetString() == motion &&
            avatar.GetProperty("mood").GetString() == mood, "invalid gesture");
    }

    private static void Check(bool success, string reason)
    {
        if (!success) throw new Exception(reason);
    }

    private sealed class Owner : IAssistantAccessPolicy
    {
        public string? ResolveOwner(ClaimsPrincipal user) => user.Identity?.Name;
    }

    private sealed class Requests : IHttpContextAccessor
    {
        public HttpContext? HttpContext { get; set; }
    }

    private sealed class SessionProbe : HttpMessageHandler, IHttpClientFactory
    {
        internal static readonly Uri Endpoint = LiveAccountSession.Endpoint("https://session.invalid");
        internal const string Bearer = "Bearer synthetic-gesture-fixture";
        internal int Checks;
        internal int? RevokeAt;
        public HttpClient CreateClient(string name)
        {
            Check(name == "mysticego-live-session", "unexpected HTTP client");
            return new(this, disposeHandler: false);
        }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Check(request.RequestUri == Endpoint && request.Headers.Authorization?.ToString() == Bearer,
                "unexpected authorization destination");
            ct.ThrowIfCancellationRequested();
            return Task.FromResult(new HttpResponseMessage(++Checks == RevokeAt ? HttpStatusCode.Unauthorized : HttpStatusCode.NoContent));
        }
    }

    private sealed class NoExecution : IApprovedActionExecutor
    {
        public Task<object> ExecuteAsync(string owner, LmProposal proposal, CancellationToken ct) => throw new Exception("Unexpected action");
    }

    // Use the real LM Studio protocol adapter. No request leaves this handler.
    private sealed class Model : HttpMessageHandler
    {
        internal int Calls;
        internal string System = "", Response = "";
        internal bool Offline, ToolsAllowed;
        internal object? Tools;
        internal IReadOnlyList<string> Last = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (request.Method == HttpMethod.Get && request.RequestUri?.AbsolutePath == "/api/v1/models")
                return Json(new { models = new[] { new { type = "llm", key = "qwen/qwen3-1.7b", loaded_instances = new[] { new { id = "fixture" } } } } });
            Check(request.Method == HttpMethod.Post && request.RequestUri?.AbsolutePath == "/v1/chat/completions", "unexpected model endpoint");
            Calls++;
            var body = await request.Content!.ReadFromJsonAsync<JsonElement>(ct);
            var messages = body.GetProperty("messages");
            Check(messages[0].GetProperty("role").GetString() == "system", "missing system instruction");
            System = messages[0].GetProperty("content").GetString()!;
            Last = messages.EnumerateArray().Skip(1).Select(m => m.GetProperty("content").GetString()!).ToArray();
            ToolsAllowed = body.TryGetProperty("tools", out _);
            if (Offline) throw new HttpRequestException("Offline");
            return Json(new { choices = new[] { new { message = new { content = Response, tool_calls = Tools } } } });
        }

        private static HttpResponseMessage Json(object body) => new(HttpStatusCode.OK) { Content = JsonContent.Create(body) };
    }
}
