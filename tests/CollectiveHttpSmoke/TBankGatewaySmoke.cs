using System.Net;
using System.Text;
using System.Text.Json;
using MysticEgo.Api.Orchestra.Funding;

internal static class TBankGatewaySmoke
{
    private const string Customer = "customer001";
    private const string Form = "https://securepayments.tinkoff.ru/checkout";
    private const string Registered = """{"TerminalKey":"merchant","CustomerKey":"customer001","Success":true,"ErrorCode":"0"}""";
    private const string Cards = """[{"CardId":"8","Status":"D"},{"CardId":"21","Status":"A"}]""";
    private const string Order = "00000000000000000000000000000001";

    private static void Check(bool ok, string name)
    {
        if (!ok) throw new Exception("TBank mock: " + name);
    }

    private static async Task Reject(Func<Task> action)
    {
        try { await action(); }
        catch (TBankGatewayException ex)
        {
            Check(ex.InnerException == null && !ex.ToString().Contains("secret"), "sanitized failure");
            return;
        }
        throw new Exception("TBank mock accepted unsafe response");
    }

    // No network handler is constructed. Every outbound request must match the next scripted step.
    private sealed class Clock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2026, 3, 1, 0, 0, 0, TimeSpan.Zero);
    }

    private sealed class Script : HttpMessageHandler
    {
        public readonly Queue<(string Method, string Reply, HttpStatusCode Code)> Steps = new();
        public void Expect(string method, string reply, HttpStatusCode code = HttpStatusCode.OK) =>
            Steps.Enqueue((method, reply, code));

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var step = Steps.Dequeue();
            Check(request.Method == HttpMethod.Post &&
                request.RequestUri?.AbsoluteUri == "https://securepay.tinkoff.ru/v2/" + step.Method, "fixed endpoint");
            using var json = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
            var body = json.RootElement;
            var token = body.GetProperty("Token").GetString();
            Check(body.GetProperty("TerminalKey").GetString() == "merchant" && token?.Length == 64, "signed");
            Check(!body.EnumerateObject().Any(x => x.Name is "Password" or "Recurrent" or "RebillId" or "PAN" or "CardData"),
                "no secrets or automatic charge");
            if (step.Method != "GetState") Check(body.GetProperty("CustomerKey").GetString() == Customer, "customer scope");
            switch (step.Method)
            {
                case "Init":
                    // Independent SHA-256 fixture for this exact payment and the UTF-8 description.
                    Check(token == "dc12bafa52b2ae335f1c92570bd3699a45bf99743c0aa2d780358bcc362c0af4" &&
                        body.GetProperty("RedirectDueDate").GetString() == "2026-03-01T04:00:00+03:00" &&
                        body.GetProperty("PayType").GetString() == "O" &&
                        body.GetProperty("Amount").GetInt64() == 12345, "one-stage signed checkout");
                    break;
                case "AddCard":
                    Check(body.GetProperty("CheckType").GetString() == "NO", "no verification debit");
                    break;
                case "RemoveCard":
                    Check(body.GetProperty("CardId").GetString() == "21", "remove active only");
                    break;
                case "GetState":
                    Check(body.GetProperty("PaymentId").GetString() == "42", "payment scope");
                    break;
            }
            if (step.Code == HttpStatusCode.ServiceUnavailable) throw new HttpRequestException("secret");
            return new HttpResponseMessage(step.Code)
            {
                Content = new StringContent(step.Reply, Encoding.UTF8, "application/json")
            };
        }
    }

    public static async Task Run()
    {
        var script = new Script();
        using var http = new HttpClient(script);
        var bank = new TBankGateway(http, "merchant", "fixture-password", new Clock());
        var ct = CancellationToken.None;
        var id = Guid.ParseExact(Order, "N");
        string Binding(string url = Form) => JsonSerializer.Serialize(new
        {
            TerminalKey = "merchant", Success = true, ErrorCode = "0", RequestKey = "abc", PaymentURL = url
        });
        string Payment(string status, string url = Form) => JsonSerializer.Serialize(new
        {
            TerminalKey = "merchant", Success = true, ErrorCode = "0", PaymentId = "42",
            OrderId = Order, Amount = 12345, Currency = "643", Status = status, PaymentURL = url
        });
        Task<TBankCheckout> Init() => bank.InitAsync(Customer, id, 12345, ct);
        Task<string> Status() => bank.StatusAsync("42", id, 12345, ct);

        script.Expect("AddCustomer", Registered);
        script.Expect("AddCard", Binding());
        Check(await bank.BindAsync(Customer, ct) == Form, "bank form");
        script.Expect("GetCardList", "[]");
        Check(!await bank.IsBoundAsync(Customer, ct), "form alone does not prove binding");
        script.Expect("AddCustomer", """{"Success":false,"ErrorCode":"7"}""");
        script.Expect("GetCustomer", Registered);
        script.Expect("AddCard", Binding());
        Check(await bank.BindAsync(Customer, ct) == Form, "existing buyer");
        script.Expect("AddCustomer", Registered.Replace(Customer, "different"));
        await Reject(() => bank.BindAsync(Customer, ct));
        script.Expect("AddCustomer", Registered);
        script.Expect("AddCard", Binding("https://securepay.tinkoff.ru.invalid/form"));
        await Reject(() => bank.BindAsync(Customer, ct));
        script.Expect("GetCardList", """[{"CustomerKey":"different","CardId":"21","Status":"A"}]""");
        await Reject(() => bank.UnbindAsync(Customer, ct));
        script.Expect("GetCardList", Cards);
        Check(await bank.IsBoundAsync(Customer, ct), "verified binding");
        script.Expect("GetCardList", Cards);
        script.Expect("RemoveCard", Registered);
        script.Expect("GetCardList", "[]");
        await bank.UnbindAsync(Customer, ct);
        script.Expect("GetCardList", Cards);
        script.Expect("RemoveCard", Registered);
        script.Expect("GetCardList", Cards);
        await Reject(() => bank.UnbindAsync(Customer, ct));

        script.Expect("Init", Payment("NEW"));
        var result = await Init();
        Check(result.PaymentId == "42" && result.Url == Form && !result.ToString().Contains(Form), "checkout");
        foreach (var url in new[] { "https://securepayments.tinkoff.ru.invalid/x", "http://securepay.tinkoff.ru/x",
            "https://buyer@securepay.tinkoff.ru/x", "https://securepay.tinkoff.ru:9000/x", Form + "#fragment",
            "https://securepay.tinkoff.ru", "https://securepay.tinkoff.ru\\host/x" })
        {
            script.Expect("Init", Payment("NEW", url));
            await Reject(Init);
        }
        foreach (var (provider, expected) in new[] { ("CONFIRMED","confirmed"), ("CANCELED","closed"),
            ("REJECTED","closed"), ("DEADLINE_EXPIRED","closed"), ("AUTHORIZED","pending"),
            ("NEW","pending"), ("REFUNDED","pending"), ("UNKNOWN","pending") })
        {
            script.Expect("GetState", Payment(provider));
            Check(await Status() == expected, "verified state " + provider);
        }
        var paid = Payment("CONFIRMED");
        foreach (var bad in new[] { paid.Replace("merchant","other"), paid.Replace("42","43"),
            paid.Replace(Order,"different"), paid.Replace("12345","12346"), paid.Replace("643","840"),
            paid.Replace("true","false"), paid.Replace("\"0\"","\"1\""), paid.Replace("{","{\"Amount\":0,"),
            Payment("CANCELED").Replace("12345","1"), "{secret", new string('x', 65537) })
        {
            script.Expect("GetState", bad);
            await Reject(Status);
        }
        script.Expect("GetState", paid, HttpStatusCode.Redirect);
        await Reject(Status);
        script.Expect("GetState", "", HttpStatusCode.ServiceUnavailable);
        await Reject(Status);
        await Reject(() => bank.InitAsync(Customer, id, -1, ct));
        await Reject(() => bank.StatusAsync("42/a", id, 12345, ct));
        Check(script.Steps.Count == 0, "all mock calls checked");
    }
}
