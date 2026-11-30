using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MysticEgo.Distributed;

internal static class EtherArtSmoke
{
    public static async Task Run(HttpClient http, NodeState state, Guid actor, Guid recipient,
        string actorToken, string recipientToken)
    {
        const string prefix = "/api/v1/collective/";
        const string portrait = "/assets/ether-portrait-v1-cartographer.webp";
        var stockId = Guid.Parse("9d60b14e-7eea-40ec-ab15-c304db815b59");
        var stockIds = new[]
        {
            stockId,
            Guid.Parse("41b0751a-603d-4dd1-9b66-bbf63746580e"),
            Guid.Parse("e6736415-03d7-46ba-9fda-0cde1555df67"),
        };
        var messagePath = prefix + "messages/" + recipient;
        var imagePath = prefix + "stickers/" + stockId + "/image";

        static void Check(bool ok, string scenario)
        {
            if (!ok) throw new Exception("Ether art: " + scenario);
        }

        object Profile(string avatar, string cover = "") => new
        {
            displayName = "Ether art", bio = "", avatarUrl = avatar, backgroundUrl = "", coverUrl = cover,
            accent = "#a16bff",
        };

        using (var edit = await http.PutAsJsonAsync(prefix + "me", Profile(portrait)))
            Check(edit.IsSuccessStatusCode, "packaged portrait must save");
        using (var me = await http.GetFromJsonAsync<JsonDocument>(prefix + "me"))
            Check(me?.RootElement.GetProperty("profile").GetProperty("avatarUrl").GetString() == portrait,
                "packaged path must survive profile reload");
        using (var edit = await http.PutAsJsonAsync(prefix + "me", Profile("/assets/unknown.webp")))
            Check(edit.StatusCode == HttpStatusCode.BadRequest, "arbitrary relative avatar paths are rejected");
        using (var edit = await http.PutAsJsonAsync(prefix + "me", Profile(portrait, portrait)))
            Check(edit.StatusCode == HttpStatusCode.BadRequest, "cover URLs retain their existing policy");
        using (var edit = await http.PutAsJsonAsync(prefix + "me", Profile("https://example.test/avatar.webp")))
            Check(edit.IsSuccessStatusCode, "custom HTTPS avatar still works");

        using (var anonymous = new HttpClient { BaseAddress = http.BaseAddress })
        using (var denied = await anonymous.GetAsync(imagePath))
            Check(denied.StatusCode == HttpStatusCode.Unauthorized, "the sticker endpoint requires account access");
        using (var denied = await http.PostAsJsonAsync(messagePath, new { stickerId = stockId }))
            Check(denied.StatusCode == HttpStatusCode.Forbidden, "stock stickers require an accepted contact");

        await state.Data.PutAsync(new FriendRequest
        {
            Id = Guid.NewGuid(), Sender = actor.ToString(), Recipient = recipient.ToString(), Status = "accepted",
        });
        foreach (var stickerId in stockIds)
        {
            using var sent = await http.PostAsJsonAsync(messagePath, new { stickerId });
            Check(sent.IsSuccessStatusCode, $"built-in sticker {stickerId} sends directly");
            using var served = await http.GetAsync(prefix + "stickers/" + stickerId + "/image");
            Check(served.IsSuccessStatusCode && served.Content.Headers.ContentType?.MediaType == "image/webp",
                $"older clients can fetch built-in sticker {stickerId} by ID");
        }
        using (var saved = await http.GetFromJsonAsync<JsonDocument>(prefix + "stickers"))
            Check(saved?.RootElement.GetArrayLength() == 0, "stock stickers consume no personal collection slots");
        using (var missing = await http.PostAsJsonAsync(messagePath, new { stickerId = Guid.NewGuid() }))
            Check(missing.StatusCode == HttpStatusCode.NotFound, "unknown sticker IDs are rejected");

        using var stock = await http.GetAsync(imagePath);
        using var image = new ByteArrayContent(await stock.Content.ReadAsByteArrayAsync());
        image.Headers.ContentType = new("application/octet-stream");
        using var upload = await http.PostAsync(prefix + "stickers?name=personal", image);
        Check(upload.IsSuccessStatusCode, "personal WebP can still be saved");
        using var savedSticker = await upload.Content.ReadFromJsonAsync<JsonDocument>();
        var privateId = savedSticker!.RootElement.GetProperty("id").GetGuid();
        var privatePath = prefix + "stickers/" + privateId + "/image";

        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", recipientToken);
        try
        {
            using var chat = await http.GetFromJsonAsync<JsonDocument>(prefix + "messages/" + actor);
            var received = chat?.RootElement.EnumerateArray()
                .Where(item => item.TryGetProperty("stickerId", out var value) && value.ValueKind == JsonValueKind.String)
                .Select(item => item.GetProperty("stickerId").GetGuid()).ToHashSet();
            Check(received is not null && stockIds.All(received.Contains),
                "recipient reads the original, cat and chibi stickers in history");
            using var denied = await http.GetAsync(privatePath);
            Check(denied.StatusCode == HttpStatusCode.NotFound, "unshared personal image is private");
            using var send = await http.PostAsJsonAsync(prefix + "messages/" + actor, new { stickerId = privateId });
            Check(send.StatusCode == HttpStatusCode.NotFound, "another account cannot send a private sticker");
        }
        finally { http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", actorToken); }
        Console.WriteLine("Ether art: profile presets, cat and chibi packs, personal sticker isolation passed");
    }
}
