using System.Net.Http.Headers;
using System.Net.Http.Json;
using Models.Data;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra.Funding;

public sealed record VoiceOffer(long PriceKopecks, int Units);
public sealed record VoiceBalance(bool Enabled, bool Bound, long Remaining, bool Pending, long PriceKopecks, int Units, bool BankAvailable);
public sealed record VoiceOrder(Guid Id, string PaymentId, long PriceKopecks, int Units, string Terminal);
public sealed record VoiceReceipt(VoiceOrder Order, DateTimeOffset CheckedAt, bool Confirmed);

[Entity("mysticego.audit.cloud.voice",1)]
public sealed class AuditCloudAccount
{
    [EntityKey] public Guid Id { get; set; }
    public string? Customer { get; set; }
    public string? CustomerTerminal { get; set; }
    public bool Bound { get; set; }
    public long Remaining { get; set; }
    public Guid LastSpokenId { get; set; }
    public long Consumed { get; set; }
    public VoiceOrder? Pending { get; set; }
    public List<VoiceReceipt> Receipts { get; set; } = [];
}

// Pilot with one authoritative Orchestra writer. The provider handles card entry.
// Only the operator configures a product and speech endpoint. No user-supplied URLs.
public sealed class AuditCloud
{
    private readonly DynamicEntityStore store;
    private readonly ITBankGateway? bank;
    private readonly VoiceOffer? offer;
    private readonly string terminal;
    private readonly Func<string,CancellationToken,Task<byte[]>>? synthesize;
    private readonly SemaphoreSlim[] gates = Enumerable.Range(0,64).Select(_=>new SemaphoreSlim(1,1)).ToArray();
    public const int Limit = 5 * 1024 * 1024;
    public const string Client = "audit-private-cloud";

    public AuditCloud(DynamicEntityStore store, ITBankGateway? bank, string terminal, VoiceOffer? offer,
        Func<string,CancellationToken,Task<byte[]>>? synthesize)
    {
        this.store = store;
        this.bank = bank;
        this.terminal = terminal;
        this.offer = offer;
        this.synthesize = synthesize;
    }

    public static AuditCloud Configure(NodeState state,IConfiguration config,IHttpClientFactory factory)
    {
        var c=config.GetSection("AuditCloud");
        var key=c["TBank:TerminalKey"];
        var password=c["TBank:Password"];
        var speechKey=c["Voice:ApiKey"];
        var model=c["Voice:Model"];
        var voice=c["Voice:Voice"];
        if (!c.GetValue<bool>("Enabled") || !c.GetValue<bool>("SingleWriter") ||
            string.IsNullOrWhiteSpace(key) || string.IsNullOrWhiteSpace(password))
            return new(state.Data,null,"",null,null);

        // A missing speech credential should never lock a buyer out of settlement or unlinking.
        var fingerprint=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(key)));
        var gateway=new TBankGateway(factory.CreateClient(Client),key,password);
        if (!long.TryParse(c["PriceKopecks"],out var price) || price is < 1 or > 100_000_000 ||
            !int.TryParse(c["Units"],out var units) || units is < 1 or > 100_000 ||
            !Uri.TryCreate(c["Voice:Endpoint"],UriKind.Absolute,out var endpoint) ||
            endpoint.Scheme!="https" || !string.IsNullOrEmpty(endpoint.UserInfo) || endpoint.Query!="" ||
            endpoint.Fragment!="" || !endpoint.AbsolutePath.EndsWith("/audio/speech",StringComparison.Ordinal) ||
            string.IsNullOrWhiteSpace(model) || string.IsNullOrWhiteSpace(voice) || string.IsNullOrWhiteSpace(speechKey))
            return new(state.Data,gateway,fingerprint,null,null);

        async Task<byte[]> Speak(string input,CancellationToken ct)
        {
            using var client=factory.CreateClient(Client);
            using var request=new HttpRequestMessage(HttpMethod.Post,endpoint);
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",speechKey);
            request.Content=JsonContent.Create(new {model,voice,input,response_format="mp3"});
            using var result=await client.SendAsync(request,ct);
            if(result.StatusCode!=System.Net.HttpStatusCode.OK || result.Content.Headers.ContentType?.MediaType!="audio/mpeg" ||
                result.Content.Headers.ContentLength>Limit) throw new HttpRequestException("Voice service unavailable");
            return await result.Content.ReadAsByteArrayAsync(ct);
        }
        return new(state.Data,gateway,fingerprint,new(price,units),Speak);
    }

    private VoiceBalance Balance(AuditCloudAccount a) => new(bank!=null && offer!=null && synthesize!=null,
        a.Bound,a.Remaining,a.Pending!=null,offer?.PriceKopecks??0,offer?.Units??0,bank!=null);

    private async Task<T> ForOwner<T>(Guid owner,Func<AuditCloudAccount,Task<T>> action,CancellationToken ct)
    {
        if(owner==Guid.Empty)throw new NodeApiException(403,"Нужна личная учётная запись.");
        var gate=gates[owner.GetHashCode() & (gates.Length-1)];
        await gate.WaitAsync(ct);
        try
        {
            var a=await store.GetAsync<AuditCloudAccount>(owner,ct)??new AuditCloudAccount{Id=owner};
            if(a.Id!=owner||a.Remaining<0||a.Consumed<0)throw new NodeApiException(503,"Счёт недоступен.");
            return await action(a);
        }
        finally {gate.Release();}
    }

    private ITBankGateway Gateway() => bank??throw new NodeApiException(503,"Оплата не подключена.");
    private ITBankGateway CustomerBank(AuditCloudAccount a)
    {
        var gateway=Gateway();
        if(a.Customer!=null && a.CustomerTerminal!=terminal)
            throw new NodeApiException(409,"Нужен терминал, на котором привязана карта.");
        return gateway;
    }

    public Task<VoiceBalance> Status(Guid owner,CancellationToken ct) =>
        ForOwner(owner,a=>Task.FromResult(Balance(a)),ct);

    public Task<string> Bind(Guid owner,CancellationToken ct) => ForOwner(owner,async a=>{
        var gateway=CustomerBank(a);
        if(offer is null)throw new NodeApiException(503,"Продажа пакетов приостановлена.");
        if(a.Bound || a.Pending!=null) throw new NodeApiException(409,"Сначала проверьте состояние оплаты.");
        if(a.Customer is null)
        {
            a.CustomerTerminal=terminal;
            a.Customer=Guid.NewGuid().ToString("N");
            await store.PutAsync(a,ct);
        }
        return await gateway.BindAsync(a.Customer,ct);
    },ct);

    public Task Unbind(Guid owner,CancellationToken ct) => ForOwner(owner,async a=>{
        if(a.Pending!=null)throw new NodeApiException(409,"Сначала проверьте платёж.");
        if(a.Customer!=null)await CustomerBank(a).UnbindAsync(a.Customer,ct);
        a.Customer=null;
        a.CustomerTerminal=null;
        a.Bound=false;
        await store.PutAsync(a,CancellationToken.None);
        return true;
    },ct);

    public Task<string> Checkout(Guid owner,VoiceOffer quote,CancellationToken ct) => ForOwner(owner,async a=>{
        var gateway=CustomerBank(a);
        if(a.Pending!=null || offer is null || quote!=offer || a.Customer is null || !a.Bound)
            throw new NodeApiException(409,"Проверьте привязку, стоимость и незавершённый платёж.");
        if(!await gateway.IsBoundAsync(a.Customer,ct))
        {
            a.Bound=false;
            await store.PutAsync(a,ct);
            throw new NodeApiException(409,"Проверьте привязку в банке.");
        }
        var id=Guid.NewGuid();
        var check=await gateway.InitAsync(a.Customer,id,offer.PriceKopecks,ct);
        if(a.Receipts.Any(r=>r.Order.PaymentId==check.PaymentId && r.Order.Terminal==terminal))
            throw new NodeApiException(409,"Платёж уже учтён.");
        a.Pending=new(id,check.PaymentId,offer.PriceKopecks,offer.Units,terminal);
        // Release the hosted URL only after durable binding. No recurring payment method exists.
        await store.PutAsync(a,CancellationToken.None);
        return check.Url;
    },ct);

    public Task<VoiceBalance> Verify(Guid owner,CancellationToken ct) => ForOwner(owner,async a=>{
        var gateway=CustomerBank(a);
        if(a.Pending is { } order)
        {
            if(order.Terminal!=terminal)throw new NodeApiException(409,"Для сверки нужен прежний терминал.");
            var status=await gateway.StatusAsync(order.PaymentId,order.Id,order.PriceKopecks,ct);
            if(status is "confirmed" or "closed")
            {
                if(status=="confirmed")a.Remaining=checked(a.Remaining+order.Units);
                a.Receipts.Add(new(order,DateTimeOffset.UtcNow,status=="confirmed"));
                a.Pending=null;
                // Receipt and balance are one durable write. A second verification cannot grant twice.
                await store.PutAsync(a,CancellationToken.None);
            }
        }
        if(a.Customer is not null)
        {
            a.Bound=await gateway.IsBoundAsync(a.Customer,ct);
            await store.PutAsync(a,ct);
        }
        return Balance(a);
    },ct);

    public Task<byte[]> Speak(Guid owner,Guid messageId,CancellationToken ct) => ForOwner(owner,async a=>{
        if(messageId==Guid.Empty)throw new NodeApiException(400,"Нужен идентификатор ответа.");
        if(messageId==a.LastSpokenId)throw new NodeApiException(409,"Этот ответ уже озвучен.");
        if(synthesize is null)throw new NodeApiException(503,"Синтез речи не подключён.");
        if(a.Remaining<1)throw new NodeApiException(402,"Нет доступных озвучек.");
        // A single current reply per account makes retries idempotent, including after a restart.
        var conversation=await store.GetAsync<AssistantConversation>(owner,ct);
        var last=conversation?.Messages.LastOrDefault();
        if(last is not { Role: "assistant" } || last.Id!=messageId || last.At<DateTimeOffset.UtcNow.AddMinutes(-5))
            throw new NodeApiException(409,"Для озвучки нужен последний ответ личного ассистента.");
        var text=last.Text.Trim();
        if(text.Length is 0 or > 2000)throw new NodeApiException(400,"Допустимо до 2000 символов.");
        var audio=await synthesize(text,ct);
        if(audio.Length>Limit || !VoiceMp3.Valid(audio))throw new NodeApiException(502,"Получен некорректный звук.");
        a.LastSpokenId=messageId;
        a.Remaining--;
        a.Consumed=checked(a.Consumed+1);
        await store.PutAsync(a,CancellationToken.None);
        return audio;
    },ct);
}
