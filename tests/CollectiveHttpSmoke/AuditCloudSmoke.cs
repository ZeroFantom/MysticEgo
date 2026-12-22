using Models.Data;
using MysticEgo.Api.Orchestra.Funding;
using MysticEgo.Distributed;

internal static class AuditCloudSmoke
{
    private sealed class Bank : ITBankGateway
    {
        public string? Registered;
        public bool Active;
        public string Result = "pending";
        public int Requests;
        private Guid order;
        public Task<string> BindAsync(string key, CancellationToken ct)
        {
            Registered = key;
            return Task.FromResult("https://securepay.tinkoff.ru/bind");
        }
        public Task<bool> IsBoundAsync(string key, CancellationToken ct) => Task.FromResult(key == Registered && Active);
        public Task UnbindAsync(string key, CancellationToken ct)
        {
            Check(key == Registered);
            Active = false;
            return Task.CompletedTask;
        }
        public Task<TBankCheckout> InitAsync(string key, Guid id, long amount, CancellationToken ct)
        {
            Check(Active && key == Registered && amount == 9000);
            order = id;
            return Task.FromResult(new TBankCheckout((++Requests).ToString(), "https://securepay.tinkoff.ru/pay"));
        }
        public Task<string> StatusAsync(string payment, Guid id, long amount, CancellationToken ct)
        {
            Check(id == order && payment == Requests.ToString() && amount == 9000);
            return Task.FromResult(Result);
        }
    }

    private static void Check(bool ok)
    {
        if (!ok) throw new InvalidOperationException("Unexpected Audit package state");
    }

    private static async Task Reject(int status, Func<Task> action)
    {
        try { await action(); }
        catch (NodeApiException e) when (e.StatusCode == status) { return; }
        throw new InvalidOperationException($"Expected Audit package error {status}");
    }

    public static async Task Run()
    {
        var path = Directory.CreateTempSubdirectory("audit-cloud-");
        try
        {
            var connection = "Data Source=" + Path.Combine(path.FullName, "state.db") + ";Pooling=False";
            var owner = Guid.NewGuid();
            var other = Guid.NewGuid();
            var bank = new Bank();
            var offer = new VoiceOffer(9000, 2);
            var store = new DynamicEntityStore(connection);
            var off = new AuditCloud(store, null, "", null, null);
            Check(!(await off.Status(owner, default)).Enabled);
            await Reject(503, () => off.Bind(owner, default));
            await Reject(403, () => off.Status(Guid.Empty, default));
            byte[] frame = new byte[417];
            frame[0] = 0xff;
            frame[1] = 0xfb;
            frame[2] = 0x90;
            byte[] audio = frame[..416];
            var renders = 0;
            async Task<Guid> Reply(string text, string role = "assistant", int age = 0)
            {
                var response = new AssistantMessage(Guid.NewGuid(), role, text, DateTimeOffset.UtcNow.AddMinutes(-age));
                await store.PutAsync(new AssistantConversation { Id = owner, Messages = [response] }, default);
                return response.Id;
            }
            AuditCloud Start(string terminal = "merchant") => new(new DynamicEntityStore(connection), bank, terminal,
                offer, (text, ct) =>
                {
                    Check(text == "private");
                    renders++;
                    return Task.FromResult(audio);
                });
            var cloud = Start();
            await Reject(409, () => cloud.Checkout(owner, offer, default));
            await cloud.Bind(owner, default);
            Check(bank.Registered is { Length: 32 } && bank.Registered != owner.ToString("N"));
            Check(!(await cloud.Verify(owner, default)).Bound);
            bank.Active = true;
            Check((await cloud.Verify(owner, default)).Bound);
            await Reject(409, () => cloud.Checkout(owner, offer with { PriceKopecks = 1 }, default));
            await Reject(409, () => cloud.Checkout(owner, offer with { Units = 200 }, default));
            await cloud.Checkout(owner, offer, default);
            await Reject(409, () => cloud.Checkout(owner, offer, default));
            await Reject(409, () => cloud.Unbind(owner, default));
            Check((await cloud.Verify(owner, default)) is { Pending: true, Remaining: 0 } && bank.Requests == 1);
            bank.Result = "closed";
            Check((await cloud.Verify(owner, default)) is { Pending: false, Remaining: 0 });
            await cloud.Checkout(owner, offer, default);
            bank.Result = "confirmed";
            await Reject(409, () => Start("another").Verify(owner, default));
            cloud = Start();
            await Task.WhenAll(Enumerable.Range(0, 12).Select(i => cloud.Verify(owner, default)));
            cloud = Start();
            Check((await cloud.Verify(owner, default)) is { Pending: false, Remaining: 2 });
            Check((await cloud.Verify(other, default)) is { Bound: false, Remaining: 0 });
            await Reject(409, () => Start("another").Checkout(owner, offer, default));
            await Reject(409, () => Start("another").Unbind(owner, default));
            var maintenance = new AuditCloud(store, bank, "merchant", null, null);
            Check((await maintenance.Status(owner, default)) is { Enabled: false, BankAvailable: true, Remaining: 2 });
            await maintenance.Unbind(owner, default);
            Check(!bank.Active && !(await cloud.Status(owner, default)).Bound);
            await Reject(503, () => maintenance.Bind(owner, default));
            await Reject(400, () => cloud.Speak(owner, Guid.Empty, default));
            var tooLong = await Reply(new string('x', 2001));
            await Reject(400, () => cloud.Speak(owner, tooLong, default));
            var old = await Reply("private", age: 6);
            await Reject(409, () => cloud.Speak(owner, old, default));
            var user = await Reply("question", "user");
            await Reject(409, () => cloud.Speak(owner, user, default));
            var first = await Reply("private");
            await Reject(409, () => cloud.Speak(owner, Guid.NewGuid(), default));
            await Reject(402, () => cloud.Speak(other, first, default));
            Check(renders == 0);
            await Reject(502, () => cloud.Speak(owner, first, default));
            audio = [73,68,51,4,0,0,0,0,0,1,0, ..frame];
            await Task.WhenAll(cloud.Speak(owner, first, default),
                Reject(409, () => cloud.Speak(owner, first, default)));
            cloud = Start();
            await Reject(409, () => cloud.Speak(owner, first, default));
            Check((await cloud.Status(owner, default)).Remaining == 1 && renders == 2);
            audio = frame;
            var next = await Reply("private");
            await cloud.Speak(owner, next, default);
            var third = await Reply("private");
            await Reject(402, () => cloud.Speak(owner, third, default));
            Check(renders == 3);
            var saved = await store.GetAsync<AuditCloudAccount>(owner, default);
            Check(saved is { Remaining: 0, Consumed: 2, Receipts.Count: 2, Customer: null } &&
                !System.Text.Json.JsonSerializer.Serialize(saved).Contains("private"));
            Console.WriteLine("Audit cloud package transactions OK (simulated bank and speech)");
        }
        finally { path.Delete(true); }
    }
}
