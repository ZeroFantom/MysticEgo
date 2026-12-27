using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Models.Data;

internal static class MessageNotificationSmoke
{
    // Seed the original descriptor and JSON payload, before any v2 read or write.
    [Entity("mysticego.social.notification", version: 1)]
    private sealed class LegacyNotice
    {
        [EntityKey] public Guid Id { get; set; } = Guid.NewGuid();
        [EntityField(Required = true)] public string Recipient { get; set; } = "";
        public string Kind { get; set; } = "message";
        public string Text { get; set; } = "";
        public bool Read { get; set; }
        public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    }

    public static async Task Run(HttpClient http, DynamicEntityStore store, Guid owner, Guid outsider, Func<Guid, string> token)
    {
        const string api = "/api/v1/collective/";
        const string body = "private fixture payload";
        var old = new LegacyNotice { Recipient = owner.ToString(), Text = "mine" };
        await store.PutAsync(old);
        await store.PutAsync(new LegacyNotice { Recipient = outsider.ToString(), Text = "private" });

        static void Check(bool ok, string step)
        {
            if (!ok) throw new Exception("Message notification: " + step);
        }
        void Login(Guid id) => http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token(id));
        async Task<JsonElement[]> Read(string path) => await http.GetFromJsonAsync<JsonElement[]>(api + path)
            ?? throw new Exception("Missing collection");
        static bool Unlinked(JsonElement row) => new[] { "senderId", "messageId" }.All(key =>
            !row.TryGetProperty(key, out var value) || value.ValueKind == JsonValueKind.Null);

        async Task<Guid> Send(Guid sender)
        {
            Login(sender);
            using var request = await http.PostAsJsonAsync(api + "contacts", new { id = owner });
            request.EnsureSuccessStatusCode();
            var contact = (await request.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
            Login(owner);
            using var accept = await http.PostAsync(api + $"contacts/{contact}/accept", null);
            accept.EnsureSuccessStatusCode();
            Login(sender);
            // Both contacts have the same display name. Client-supplied references must not win.
            using var sent = await http.PostAsJsonAsync(api + $"messages/{owner}",
                new { text = body, senderId = outsider, messageId = old.Id });
            sent.EnsureSuccessStatusCode();
            var message = (await sent.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
            Check(message != Guid.Empty && message != old.Id, "server-generated message ID");
            Login(owner);
            var saved = (await Read($"messages/{sender}")).Single();
            Check(saved.GetProperty("id").GetGuid() == message && saved.GetProperty("sender").GetGuid() == sender,
                "saved conversation identity");
            return message;
        }

        var original = http.DefaultRequestHeaders.Authorization;
        try
        {
            Login(owner);
            using var initial = await http.GetAsync(api + "notifications");
            initial.EnsureSuccessStatusCode();
            Check(initial.Headers.CacheControl?.NoStore == true, "notice feed may be cached");
            var legacy = (await initial.Content.ReadFromJsonAsync<JsonElement[]>())!.Single();
            Check(legacy.GetProperty("id").GetGuid() == old.Id && legacy.GetProperty("text").GetString() == old.Text
                && Unlinked(legacy), "v1 notice remains private and has no inferred sender");
            var first = Guid.NewGuid();
            var second = Guid.NewGuid();
            var firstMessage = await Send(first);
            var secondMessage = await Send(second);
            var feed = await Read("notifications");
            var linked = feed.Where(row => !Unlinked(row)).ToArray();
            Check(linked.Length == 2 && linked.All(row => row.GetProperty("kind").GetString() == "message"
                && !row.GetRawText().Contains(body)), "only message notices carry references, without body");
            JsonElement Notice(Guid sender) => linked.Single(row => row.GetProperty("senderId").GetGuid() == sender);
            var target = Notice(second);
            Check(Notice(first).GetProperty("messageId").GetGuid() == firstMessage
                && target.GetProperty("messageId").GetGuid() == secondMessage, "distinct contacts");
            var id = target.GetProperty("id").GetGuid();
            var mark = api + $"notifications/{id}/read";
            foreach (var other in new[] { first, second, outsider })
            {
                Login(other);
                Check((await Read("notifications")).All(row => row.GetProperty("id").GetGuid() != id && Unlinked(row)),
                    "no cross-account notice");
                using var denied = await http.PostAsync(mark, null);
                Check(denied.StatusCode == HttpStatusCode.NotFound, "only recipient can mark read");
            }
            Login(owner);
            Check(!(await Read("notifications")).Single(row => row.GetProperty("id").GetGuid() == id)
                .GetProperty("read").GetBoolean(), "failed reads do not modify state");
            for (var attempt = 0; attempt < 2; attempt++)
            {
                using var result = await http.PostAsync(mark, null);
                result.EnsureSuccessStatusCode();
            }
            var read = (await Read("notifications")).Single(row => row.GetProperty("read").GetBoolean());
            Check(read.GetProperty("id").GetGuid() == id && read.GetProperty("messageId").GetGuid() == secondMessage
                && read.GetProperty("senderId").GetGuid() == second, "repeat read preserves correspondence");
        }
        finally { http.DefaultRequestHeaders.Authorization = original; }
        Console.WriteLine("Message notifications: v1 upgrade, second contact, account isolation and repeat read passed");
    }
}
