using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

// Synthetic protocol only, NOT any real provider's signature specification.
// Trusted server-selected adapter and key; no HTTP, DI or production activation.
public sealed class KycWebhookLedger(AuthDbContext db,IKycProvider provider)
{
    public enum ReceiptResult { Invalid, UnknownReference, Accepted, Duplicate, Conflict }
    public enum ProcessResult { Invalid, Retry, Completed, AlreadyProcessed }
    private static bool Identifier(string? value,int max)=>value is {Length:>0}&&value.Length<=max&&
        value.All(c=>char.IsAsciiLetterOrDigit(c)||c is '-' or '_');
    private static DateTime Normalize(DateTime utc)=>new(utc.Ticks-utc.Ticks%10,DateTimeKind.Utc);
    private IQueryable<KycWebhookReceipt> Receipts(string id)=>db.Set<KycWebhookReceipt>()
        .Where(x=>x.ProviderId==provider.ProviderId&&x.EventId==id);

    private static bool Signature(string providerId,long timestamp,byte[] body,string? signature,byte[] key,DateTime now)
    {
        if(now.Kind!=DateTimeKind.Utc||!Identifier(providerId,64)||body.Length is <1 or >4096||
            key.Length<32||signature is not {Length:64})return false;
        var seconds=new DateTimeOffset(now).ToUnixTimeSeconds();
        if(timestamp<seconds-300||timestamp>seconds+300)return false;
        byte[] supplied;
        try{supplied=Convert.FromHexString(signature);}catch(FormatException){return false;}
        var prefix=Encoding.ASCII.GetBytes("mysticego-kyc-fixture-v1\n"+providerId+"\n"+
            timestamp.ToString(CultureInfo.InvariantCulture)+"\n");
        var expected=HMACSHA256.HashData(key,prefix.Concat(body).ToArray());
        return CryptographicOperations.FixedTimeEquals(supplied,expected);
    }

    private static (string Id,string Reference)? Parse(byte[] body)
    {
        try
        {
            using var json=JsonDocument.Parse(body,new JsonDocumentOptions{MaxDepth=4});
            if(json.RootElement.ValueKind!=JsonValueKind.Object)return null;
            string? id=null,reference=null;
            foreach(var field in json.RootElement.EnumerateObject())
            {
                if(field.Value.ValueKind!=JsonValueKind.String)return null;
                if(field.Name=="eventId"&&id is null)id=field.Value.GetString();
                else if(field.Name=="reference"&&reference is null)reference=field.Value.GetString();
                else return null;
            }
            return Identifier(id,128)&&Identifier(reference,160)?(id!,reference!):null;
        }
        catch(JsonException){return null;}
    }

    public async Task<ReceiptResult> AcceptAsync(long timestamp,byte[] rawBody,string? signature,byte[] key,
        DateTime now,CancellationToken ct)
    {
        if(!Signature(provider.ProviderId,timestamp,rawBody,signature,key,now))return ReceiptResult.Invalid;
        if(Parse(rawBody) is not {} signal)return ReceiptResult.Invalid;
        var digest=Convert.ToHexString(SHA256.HashData(rawBody));
        var existing=await Receipts(signal.Id).AsNoTracking().SingleOrDefaultAsync(ct);
        if(existing is not null)return existing.BodyDigest==digest?ReceiptResult.Duplicate:ReceiptResult.Conflict;
        var binding=await db.Set<KycProviderEvidence>().AsNoTracking()
            .SingleOrDefaultAsync(x=>x.ProviderId==provider.ProviderId&&x.ProviderReference==signal.Reference&&
                db.Set<AccountKycState>().Any(s=>s.UserId==x.UserId&&s.AttemptId==x.AttemptId)&&
                db.Users.Any(u=>u.Id==x.UserId&&u.IsActive),ct);
        if(binding is null)return ReceiptResult.UnknownReference;
        var receipt=new KycWebhookReceipt{ProviderId=provider.ProviderId,EventId=signal.Id,
            AttemptId=binding.AttemptId,BodyDigest=digest,ReceivedUtc=Normalize(now)};
        db.Add(receipt);
        try{await db.SaveChangesAsync(ct);return ReceiptResult.Accepted;}
        catch(DbUpdateException ex) when(ex.InnerException is Npgsql.PostgresException {SqlState:"23505"}||
            ex.InnerException is Microsoft.Data.Sqlite.SqliteException {SqliteErrorCode:19,SqliteExtendedErrorCode:1555 or 2067})
        {
            db.Entry(receipt).State=EntityState.Detached;
            var winner=await Receipts(signal.Id).AsNoTracking().SingleOrDefaultAsync(ct);
            return winner?.BodyDigest==digest?ReceiptResult.Duplicate:ReceiptResult.Conflict;
        }
    }

    // An internal caller may retry a receipt after a failure or process restart.
    // Concurrent workers may read upstream twice; reconciliation CAS protects mutations.
    public async Task<ProcessResult> ProcessAsync(string eventId,DateTime now,CancellationToken ct)
    {
        if(now.Kind!=DateTimeKind.Utc||!Identifier(provider.ProviderId,64)||!Identifier(eventId,128))return ProcessResult.Invalid;
        now=Normalize(now);
        var receipt=await Receipts(eventId).AsNoTracking().SingleOrDefaultAsync(ct);
        if(receipt is null||receipt.ReceivedUtc>now)return ProcessResult.Invalid;
        if(receipt.ProcessedUtc is not null)return ProcessResult.AlreadyProcessed;
        var binding=await db.Set<KycProviderEvidence>().AsNoTracking()
            .SingleOrDefaultAsync(x=>x.ProviderId==provider.ProviderId&&x.AttemptId==receipt.AttemptId,ct);
        if(binding is null)return ProcessResult.Invalid;
        var result=await new KycReconciliationLedger(db,provider).ReconcileAsync(binding.UserId,binding.AttemptId,now,ct);
        if(result is not (KycReconciliationLedger.Result.Recorded or KycReconciliationLedger.Result.Unchanged))
            return ProcessResult.Retry;
        var count=await Receipts(eventId).Where(x=>x.ProcessedUtc==null&&x.AttemptId==receipt.AttemptId)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.ProcessedUtc,(DateTime?)now),ct);
        return count==1?ProcessResult.Completed:ProcessResult.AlreadyProcessed;
    }
}
