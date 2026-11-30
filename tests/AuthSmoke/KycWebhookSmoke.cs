using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;
using Receipt=Models.Autorization.Services.KycWebhookLedger.ReceiptResult;
using Process=Models.Autorization.Services.KycWebhookLedger.ProcessResult;

internal static class KycWebhookSmoke
{
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        var user=new User{Login="kyc-webhook-owner",PasswordHash="fixture"};
        var now=DateTime.UtcNow;
        var provider=new SyntheticKycProvider(()=>new DateTimeOffset(now));
        var key=RandomNumberGenerator.GetBytes(32);
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        Guid attempt;
        await using(var db=new AuthDbContext(options))
        {
            await db.Database.ExecuteSqlRawAsync("DROP TABLE kyc_webhook_work");
            await db.Database.ExecuteSqlRawAsync("DROP TABLE kyc_webhook_receipts");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
            db.Users.Add(user);await db.SaveChangesAsync();
            attempt=await new KycLifecycleLedger(db).StartAsync(user.Id,0,now,default)
                ??throw new Exception("Missing webhook fixture attempt");
            Require(await new KycReconciliationLedger(db,provider).AttachAsync(user.Id,attempt,now,default)
                ==KycReconciliationLedger.Result.Recorded,"Missing provider binding");
        }
        var session=await provider.StartAsync(attempt,default);
        byte[] Body(string eventId,string reference)=>JsonSerializer.SerializeToUtf8Bytes(new{eventId,reference});
        var stamp=new DateTimeOffset(now).ToUnixTimeSeconds();
        string Sign(byte[] body,long time,string? domain=null,byte[]? secret=null)
        {
            var prefix=Encoding.ASCII.GetBytes("mysticego-kyc-fixture-v1\n"+(domain??provider.ProviderId)+"\n"+
                time.ToString(CultureInfo.InvariantCulture)+"\n");
            return Convert.ToHexString(HMACSHA256.HashData(secret??key,prefix.Concat(body).ToArray()));
        }
        async Task<Receipt> Accept(byte[] body,long time,string signature)
        {
            await using var db=new AuthDbContext(options);
            return await new KycWebhookLedger(db,provider).AcceptAsync(time,body,signature,key,now,default);
        }
        async Task<Process> Run(string id)
        {
            await using var db=new AuthDbContext(options);
            return await new KycWebhookLedger(db,provider).ProcessAsync(id,now,default);
        }
        var body=Body("event-1",session.ProviderReference);
        var signature=Sign(body,stamp);
        Require(await Accept(body,stamp,Sign(body,stamp,domain:"foreign"))==Receipt.Invalid&&
            await Accept(body,stamp,Sign(body,stamp,secret:RandomNumberGenerator.GetBytes(32)))==Receipt.Invalid&&
            await Accept(body,stamp,"invalid")==Receipt.Invalid&&
            await Accept(body,stamp-301,Sign(body,stamp-301))==Receipt.Invalid&&
            await Accept(body,stamp+301,Sign(body,stamp+301))==Receipt.Invalid,"Invalid signature/domain/time accepted");
        Require(await Accept(Body("event-2",session.ProviderReference),stamp,signature)==Receipt.Invalid,"Tampered body accepted");
        var unknown=Body("event-3","unknown");
        Require(await Accept(unknown,stamp,Sign(unknown,stamp))==Receipt.UnknownReference,"Unknown reference queued");
        var malformed=Encoding.UTF8.GetBytes("{\"eventId\":\"e\",\"eventId\":\"duplicate\",\"reference\":\"x\"}");
        var status=JsonSerializer.SerializeToUtf8Bytes(new{eventId="event-4",reference=session.ProviderReference,outcome="verified"});
        var oversized=new byte[4097];
        Require(await Accept(malformed,stamp,Sign(malformed,stamp))==Receipt.Invalid&&
            await Accept(status,stamp,Sign(status,stamp))==Receipt.Invalid&&
            await Accept(oversized,stamp,Sign(oversized,stamp))==Receipt.Invalid,"Invalid payload accepted");
        var receipts=await Task.WhenAll(Accept(body,stamp,signature),Accept(body,stamp,signature));
        Require(receipts.Count(x=>x==Receipt.Accepted)==1&&receipts.Count(x=>x==Receipt.Duplicate)==1,"Receipt CAS failed");
        var conflict=Body("event-1","different");
        Require(await Accept(conflict,stamp,Sign(conflict,stamp))==Receipt.Conflict,"Event ID collision accepted");
        await using(var db=new AuthDbContext(options))
            Require((await db.Set<KycProviderEvidence>().SingleAsync(x=>x.AttemptId==attempt)).Version==0,"Intake changed evidence");
        provider.SetAvailable(false);
        var outage=false;
        try{await Run("event-1");}catch(InvalidOperationException){outage=true;}
        Require(outage,"Provider outage swallowed");
        await using(var db=new AuthDbContext(options))
            Require((await db.Set<KycWebhookReceipt>().SingleAsync(x=>x.EventId=="event-1")).ProcessedUtc is null,"Failed receipt completed");
        provider.SetAvailable(true);
        now=now.AddSeconds(1);
        Require(provider.Advance(attempt,KycProviderOutcome.Approved),"Fixture approval failed");
        Require(await Run("event-1")==Process.Completed&&await Run("event-1")==Process.AlreadyProcessed,"Retry or replay failed");
        await using(var db=new AuthDbContext(options))
        {
            var evidence=await db.Set<KycProviderEvidence>().SingleAsync(x=>x.AttemptId==attempt);
            Require(evidence.Outcome==(int)KycProviderOutcome.Approved&&evidence.Version==2&&
                (await new KycLifecycleLedger(db).ReadAsync(user.Id,now,default))?.State==KycLifecycleLedger.Pending&&
                !await db.Set<PersonAccountBinding>().AnyAsync(x=>x.UserId==user.Id)&&
                !await db.RefreshTokens.AnyAsync(x=>x.UserId==user.Id),"Webhook granted authority");
        }
        await KycWorkerSmoke.RunProvider(options,provider,attempt,now);
        CryptographicOperations.ZeroMemory(key);
        await KycIdentityResolutionSmoke.RunProvider(options);
        Console.WriteLine("KYC webhook smoke passed (raw HMAC, domain/time, deduplication, durable retry and authoritative read)");
    }
}
