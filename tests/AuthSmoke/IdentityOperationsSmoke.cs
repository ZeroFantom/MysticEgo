using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;
using System.Text.Json;

internal static class IdentityOperationsSmoke
{
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
        var now=DateTime.UtcNow;
        await using var db=new AuthDbContext(options);
        var baseline=await new IdentityOperationsLedger(db).ReadAsync(now,default);
        var rows=Enumerable.Range(0,100).Select(i=>new KycWebhookReceipt{
            ProviderId="fixture-private-provider",EventId="private-event-"+i,AttemptId=Guid.NewGuid(),
            BodyDigest=new string('A',64),ReceivedUtc=now.AddMinutes(-20)}).ToArray();
        db.AddRange(rows);await db.SaveChangesAsync();
        var snapshot=await new IdentityOperationsLedger(db).ReadAsync(now,default);
        Require(snapshot.WebhookBacklog=="100+"&&snapshot.StaleWebhookBacklog=="100+"&&
            snapshot.ProviderHealth=="not-configured"&&snapshot.WorkerHealth=="not-configured","Operational snapshot invalid");
        var json=JsonSerializer.Serialize(snapshot);
        Require(!json.Contains("private-event")&&!json.Contains("fixture-private-provider")&&!json.Contains(rows[0].AttemptId.ToString())&&
            JsonDocument.Parse(json).RootElement.EnumerateObject().Count()==6,"Operations snapshot leaked private fields");
        await db.Set<KycWebhookReceipt>().Where(x=>x.ProviderId=="fixture-private-provider")
            .ExecuteDeleteAsync();
        Require(await new IdentityOperationsLedger(db).ReadAsync(now,default)==baseline,"Diagnostics fixture changed baseline");
        Require(IdentityOperationsLedger.Band(0)=="none"&&IdentityOperationsLedger.Band(9)=="1-9"&&
            IdentityOperationsLedger.Band(10)=="10-99"&&IdentityOperationsLedger.Band(100)=="100+","Backlog band boundary");
        Console.WriteLine("Identity operations smoke passed (bounded aggregates, no identifiers, explicit unknown health)");
    }
}
