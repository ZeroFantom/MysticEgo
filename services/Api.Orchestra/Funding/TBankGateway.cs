using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace MysticEgo.Api.Orchestra.Funding;

public interface ITBankGateway
{
    Task<string> BindAsync(string customerKey, CancellationToken ct);
    Task<bool> IsBoundAsync(string customerKey, CancellationToken ct);
    Task UnbindAsync(string customerKey, CancellationToken ct);
    Task<TBankCheckout> InitAsync(string customerKey, Guid orderId, long amount, CancellationToken ct);
    Task<string> StatusAsync(string paymentId, Guid orderId, long amount, CancellationToken ct);
}

public sealed record TBankCheckout(string PaymentId, string Url)
{
    public override string ToString() => nameof(TBankCheckout);
}

public sealed class TBankGatewayException() : Exception("Не удалось подтвердить ответ Т-Банка.");

// This transport has no capture, recurrent charge or card entry method. The buyer
// enters payment details on the bank's site. The registered client must disable
// proxy, cookies, automatic redirects and retries for all of the POST operations.
public sealed class TBankGateway(HttpClient http, string terminalKey, string password, TimeProvider? clock = null) : ITBankGateway
{
    private const string Api = "https://securepay.tinkoff.ru/v2/";
    private const string Description = "MysticEgo Audit · Пакет облачной озвучки";
    private const int MaxBody = 65536;

    public async Task<string> BindAsync(string customerKey, CancellationToken ct)
    {
        ValidateCustomer(customerKey);
        using var created = await Post("AddCustomer", new() { ["CustomerKey"] = customerKey }, ct);
        if (created.RootElement.ValueKind == JsonValueKind.Object &&
            created.RootElement.TryGetProperty("Success", out var success) && success.ValueKind == JsonValueKind.False)
        {
            // A previously registered customer can return after closing the first form.
            // Verify that the exact account exists instead of trusting an error description.
            using var existing = await Post("GetCustomer", new() { ["CustomerKey"] = customerKey }, ct);
            RequireSuccess(existing.RootElement);
            Match(existing.RootElement, "CustomerKey", customerKey);
        }
        else
        {
            RequireSuccess(created.RootElement);
            Match(created.RootElement, "CustomerKey", customerKey);
        }

        // NO requests no verification debit and no recurrent-payment identifier.
        using var result = await Post("AddCard", new() { ["CustomerKey"] = customerKey, ["CheckType"] = "NO" }, ct);
        var root = result.RootElement;
        RequireSuccess(root);
        MatchIfPresent(root, "CustomerKey", customerKey);
        return HostedForm(root);
    }

    public async Task<bool> IsBoundAsync(string customerKey, CancellationToken ct) =>
        (await ActiveCards(customerKey, ct)).Count != 0;

    private async Task<List<string>> ActiveCards(string customerKey, CancellationToken ct)
    {
        ValidateCustomer(customerKey);
        using var result = await Post("GetCardList", new() { ["CustomerKey"] = customerKey }, ct);
        var root = result.RootElement;
        if (root.ValueKind != JsonValueKind.Array || root.GetArrayLength() > 100)
            throw new TBankGatewayException();
        var active = new List<string>();
        foreach (var item in root.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) throw new TBankGatewayException();
            MatchIfPresent(item, "TerminalKey", terminalKey);
            MatchIfPresent(item, "CustomerKey", customerKey);
            var status = Field(item, "Status");
            if (status is "D" or "I" or "E") continue;
            if (status != "A") throw new TBankGatewayException();
            var id = Identifier(item, "CardId", 40);
            if (!active.Contains(id)) active.Add(id);
        }
        return active;
    }

    public async Task UnbindAsync(string customerKey, CancellationToken ct)
    {
        var ids = await ActiveCards(customerKey, ct);
        foreach (var cardId in ids)
        {
            using var result = await Post("RemoveCard", new()
                { ["CustomerKey"] = customerKey, ["CardId"] = cardId }, ct);
            var root = result.RootElement;
            RequireSuccess(root);
            MatchIfPresent(root, "CustomerKey", customerKey);
            if (root.TryGetProperty("CardId", out _) && Identifier(root, "CardId", 40) != cardId)
                throw new TBankGatewayException();
        }
        if (ids.Count != 0 && await IsBoundAsync(customerKey, ct)) throw new TBankGatewayException();
    }

    public async Task<TBankCheckout> InitAsync(string customerKey, Guid orderId, long amount, CancellationToken ct)
    {
        ValidateCustomer(customerKey);
        ValidateOrder(orderId, amount);
        using var result = await Post("Init", new()
        {
            ["CustomerKey"] = customerKey, ["OrderId"] = orderId.ToString("N"),
            ["RedirectDueDate"] = (clock ?? TimeProvider.System).GetUtcNow().AddHours(1)
                .ToOffset(TimeSpan.FromHours(3)).ToString("yyyy-MM-dd'T'HH:mm:sszzz", CultureInfo.InvariantCulture),
            ["Amount"] = amount, ["PayType"] = "O", ["Description"] = Description
        }, ct);
        var root = result.RootElement;
        RequireOrder(root, orderId, amount);
        MatchIfPresent(root, "CustomerKey", customerKey);
        Match(root, "Status", "NEW");
        return new TBankCheckout(Identifier(root, "PaymentId", 20), HostedForm(root));
    }

    public async Task<string> StatusAsync(string paymentId, Guid orderId, long amount, CancellationToken ct)
    {
        ValidateOrder(orderId, amount);
        if (!Digits(paymentId, 20)) throw new TBankGatewayException();
        using var result = await Post("GetState", new() { ["PaymentId"] = paymentId }, ct);
        var root = result.RootElement;
        RequireOrder(root, orderId, amount);
        if (Identifier(root, "PaymentId", 20) != paymentId) throw new TBankGatewayException();
        // Return paths, notifications and temporary authorization are not settlement.
        return Field(root, "Status") switch
        {
            "CONFIRMED" => "confirmed",
            "CANCELED" or "REJECTED" or "DEADLINE_EXPIRED" => "closed",
            _ => "pending"
        };
    }

    private void RequireOrder(JsonElement root, Guid orderId, long amount)
    {
        RequireSuccess(root);
        Match(root, "OrderId", orderId.ToString("N"));
        if (!root.TryGetProperty("Amount", out var sum) || sum.ValueKind != JsonValueKind.Number ||
            !sum.TryGetInt64(out var actual) || actual != amount) throw new TBankGatewayException();
        if (root.TryGetProperty("Currency", out var currency) && currency.ToString() is not ("643" or "RUB"))
            throw new TBankGatewayException();
    }

    private void RequireSuccess(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("Success", out var success) ||
            success.ValueKind != JsonValueKind.True || !root.TryGetProperty("ErrorCode", out var code) ||
            code.ToString() != "0") throw new TBankGatewayException();
        Match(root, "TerminalKey", terminalKey);
    }

    private static void ValidateCustomer(string key)
    {
        if (key is not { Length: > 0 and <= 36 } || !key.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-'))
            throw new TBankGatewayException();
    }

    private static void ValidateOrder(Guid id, long amount)
    {
        if (id == Guid.Empty || amount is <= 0 or > 1_000_000_000_000) throw new TBankGatewayException();
    }

    private static bool Digits(string? value, int max) =>
        !string.IsNullOrEmpty(value) && value.Length <= max && value.All(char.IsAsciiDigit);

    private static string Identifier(JsonElement root, string key, int max)
    {
        if (!root.TryGetProperty(key, out var item) || !Digits(item.ToString(), max))
            throw new TBankGatewayException();
        return item.ToString();
    }

    private static string Field(JsonElement root, string key) =>
        root.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String &&
        value.GetString() is { Length: > 0 } text ? text : throw new TBankGatewayException();

    private static void Match(JsonElement root, string key, string expected)
    {
        if (Field(root, key) != expected) throw new TBankGatewayException();
    }

    private static void MatchIfPresent(JsonElement root, string key, string expected)
    {
        if (root.TryGetProperty(key, out _)) Match(root, key, expected);
    }

    private static string HostedForm(JsonElement root)
    {
        var text = Field(root, "PaymentURL");
        if (text.Length > 2048 || text.Any(c => c <= ' ' || c >= 127 || c is '\\' or '#' or '@') ||
            !Uri.TryCreate(text, UriKind.Absolute, out var url) || url.Scheme != "https" ||
            url.Host is not ("securepayments.tinkoff.ru" or "securepay.tinkoff.ru") ||
            !url.IsDefaultPort || url.UserInfo.Length != 0 || url.AbsolutePath.Trim('/').Length == 0)
            throw new TBankGatewayException();
        return url.AbsoluteUri;
    }

    private async Task<JsonDocument> Post(string method, Dictionary<string, object> fields, CancellationToken ct)
    {
        if (terminalKey is not { Length: > 0 and <= 64 } || string.IsNullOrWhiteSpace(password))
            throw new TBankGatewayException();
        fields["TerminalKey"] = terminalKey;
        // Only scalar fields are used in this adapter. Password participates in
        // the bank's SHA-256 signature but never appears in the transmitted object.
        var signed = fields.Append(new KeyValuePair<string, object>("Password", password))
            .OrderBy(x => x.Key, StringComparer.Ordinal).Select(x => Convert.ToString(x.Value, CultureInfo.InvariantCulture));
        fields["Token"] = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Concat(signed))));
        using var body = new ByteArrayContent(JsonSerializer.SerializeToUtf8Bytes(fields));
        body.Headers.ContentType = new MediaTypeHeaderValue("application/json") { CharSet = "utf-8" };
        var target = new Uri(Api + method);
        using var request = new HttpRequestMessage(HttpMethod.Post, target) { Content = body };
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        try
        {
            using var reply = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if (reply.StatusCode != HttpStatusCode.OK || reply.RequestMessage?.RequestUri is { } final && final != target ||
                reply.Content.Headers.ContentLength > MaxBody ||
                !string.Equals(reply.Content.Headers.ContentType?.MediaType, "application/json", StringComparison.OrdinalIgnoreCase))
                throw new TBankGatewayException();
            await reply.Content.LoadIntoBufferAsync(MaxBody, timeout.Token);
            return JsonDocument.Parse(await reply.Content.ReadAsByteArrayAsync(timeout.Token),
                new JsonDocumentOptions { MaxDepth = 12, AllowDuplicateProperties = false });
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw new OperationCanceledException(ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or OperationCanceledException or
                                       InvalidOperationException or JsonException or FormatException)
        {
            throw new TBankGatewayException();
        }
    }
}
