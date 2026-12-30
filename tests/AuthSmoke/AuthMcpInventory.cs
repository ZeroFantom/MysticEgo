using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

/// <summary>Проверяет доступ к описаниям инструментов через полный HTTP-конвейер Auth
/// на одноразовых данных. Не вызывает инструменты и не регистрирует новые права.</summary>
internal static class AuthMcpInventory
{
    private const string Protocol = "2024-11-05";
    private sealed record Contract(string Id, string Version, Dictionary<string, JsonElement> Tools);

    // Независимые ожидания. Расширение списков допустимых действий требует ревью.
    private static readonly object Uuid = new { type = "string", format = "uuid" };
    private static object Choice(params string[] values) => new { type = "string", @enum = values };
    private static JsonElement Schema(params (string Name, object Spec)[] fields) =>
        JsonSerializer.SerializeToElement(new
        {
            type = "object",
            properties = fields.ToDictionary(f => f.Name, f => f.Spec),
            required = fields.Select(f => f.Name),
            additionalProperties = false
        });

    private static readonly Contract[] Contracts =
    [
        new("auth.DeviceActions.Mcp", "0.2", new()
        {
            ["device.list"] = Schema(),
            ["device.request"] = Schema(("targetId", Uuid), ("action", Choice("open-assistant", "open-collective",
                "open-profile", "open-avatars", "signal-device", "open-app-settings", "show-device-info"))),
            ["avatar.handoff"] = Schema(("targetId", Uuid), ("motion", Choice("idle", "wave", "nod", "walk", "sit", "dance")),
                ("mood", Choice("neutral", "happy", "sad", "angry", "surprised")),
                ("phaseSeconds", new { type = "number", minimum = 0, maximum = 3600 })),
            ["device.status"] = Schema(("requestId", Uuid)),
            ["device.cancel"] = Schema(("requestId", Uuid))
        }),
        new("auth.MobileAgent.Mcp", "0.1", new()
        {
            ["mobile.list"] = Schema(),
            ["mobile.request"] = Schema(("targetId", Uuid), ("action", Choice("battery-status", "vibrate", "open-assistant"))),
            ["mobile.status"] = Schema()
        })
    ];

    internal static async Task VerifyAsync(IServiceProvider services, RequestDelegate pipeline,
        IReadOnlyDictionary<string, string> inventory)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
        var tokens = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Login = "inventory-fixture" };
        var session = Guid.NewGuid();
        var refresh = new RefreshToken
        {
            User = user, SessionId = session, Token = tokens.GenerateRefreshToken(),
            ExpiresAt = DateTime.UtcNow.AddMinutes(10)
        };
        db.RefreshTokens.Add(refresh);
        await db.SaveChangesAsync();
        var noSession = tokens.GenerateAccessToken(user, []).Token;
        var active = new[]
        {
            (Role: "account", Token: tokens.GenerateAccessToken(user, [], sessionId: session).Token),
            (Role: "system.developer", Token: tokens.GenerateAccessToken(user, ["system.developer"], sessionId: session).Token)
        };
        foreach (var contract in Contracts)
        {
            var path = inventory[contract.Id];
            await Request(path, "tools/list", "anonymous", null, 401);
            await Request(path, "tools/list", "no-session", noSession, 401);
            foreach (var (role, token) in active)
            {
                var init = await Request(path, "initialize", role, token, 200);
                var listing = await Request(path, "tools/list", role, token, 200);
                Compare(contract, role, init, listing);
            }
        }

        // Повторяем запросы с теми же, ещё действительными JWT после отзыва сессии.
        db.RefreshTokens.Remove(refresh);
        await db.SaveChangesAsync();
        foreach (var contract in Contracts)
        {
            foreach (var (role, token) in active)
                await Request(inventory[contract.Id], "tools/list", "revoked-" + role, token, 401);
            Console.WriteLine($"{contract.Id} v{contract.Version}: {contract.Tools.Count} schemas matched for account and system.developer, anonymous/no-session/revoked denied");
        }

        async Task<JsonElement> Request(string path, string method, string role, string? bearer, int expected)
        {
            await using var requestScope = services.CreateAsyncScope();
            var ctx = new DefaultHttpContext { RequestServices = requestScope.ServiceProvider };
            ctx.Connection.RemoteIpAddress = IPAddress.Loopback;
            ctx.Request.Scheme = "https";
            ctx.Request.Host = new HostString("127.0.0.1");
            ctx.Request.Method = HttpMethods.Post;
            ctx.Request.Path = path;
            ctx.Request.ContentType = "application/json";
            var payload = JsonSerializer.SerializeToUtf8Bytes(new { jsonrpc = "2.0", id = 1, method });
            using var input = new MemoryStream(payload);
            using var output = new MemoryStream();
            ctx.Request.ContentLength = payload.Length;
            ctx.Request.Body = input;
            ctx.Response.Body = output;
            if (bearer is not null) ctx.Request.Headers.Authorization = "Bearer " + bearer;
            await pipeline(ctx);
            var label = $"{path} {method} ({role})";
            if (ctx.Response.StatusCode != expected)
                throw new InvalidOperationException($"{label}: expected HTTP {expected}, got {ctx.Response.StatusCode}");
            if (expected == 401)
            {
                if (output.ToArray().AsSpan().IndexOf("\"tools\""u8) >= 0)
                    throw new InvalidOperationException($"{label}: tool list leaked in denial");
                return default;
            }
            var envelope = JsonSerializer.Deserialize<JsonElement>(output.ToArray());
            if (envelope.GetProperty("jsonrpc").GetString() != "2.0" || envelope.GetProperty("id").GetInt32() != 1 ||
                envelope.TryGetProperty("error", out _))
                throw new InvalidOperationException($"{label}: invalid JSON-RPC envelope");
            return envelope.GetProperty("result");
        }
    }

    private static void Compare(Contract contract, string role, JsonElement init, JsonElement listing)
    {
        var label = $"{contract.Id} ({role})";
        if (init.GetProperty("protocolVersion").GetString() != Protocol ||
            init.GetProperty("serverInfo").GetProperty("version").GetString() != contract.Version ||
            !init.GetProperty("capabilities").TryGetProperty("tools", out _) ||
            listing.TryGetProperty("nextCursor", out _))
            throw new InvalidDataException($"{label}: MCP protocol, version, capabilities or pagination changed");

        var pending = new Dictionary<string, JsonElement>(contract.Tools);
        foreach (var tool in listing.GetProperty("tools").EnumerateArray())
        {
            var name = tool.GetProperty("name").GetString();
            if (name is null || !pending.Remove(name, out var expected))
                throw new InvalidDataException($"{label}: unexpected or duplicate MCP tool {name}");
            if (!JsonElement.DeepEquals(expected, tool.GetProperty("inputSchema")))
                throw new InvalidDataException($"{label}: changed input schema for {name}");
        }
        if (pending.Count != 0)
            throw new InvalidDataException($"{label}: missing MCP tools {string.Join(", ", pending.Keys)}");
    }
}
