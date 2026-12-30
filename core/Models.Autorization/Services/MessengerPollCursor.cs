using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
namespace Models.Autorization.Services;

/// <summary>Single-owner checkpoint per configured realm; cursor advances only after dispatch. Durable receipts fence replay.</summary>
public sealed class MessengerPollCursor(AuthDbContext db,TimeProvider clock)
{
    private IQueryable<MessengerPollCheckpoint> For(MessengerRealm realm)=>db.MessengerPollCheckpoints.Where(x=>x.Provider==realm.Provider&&x.BotId==realm.BotId);
    private IQueryable<MessengerPollCheckpoint> Own(MessengerRealm realm,Guid owner,DateTime now)=>For(realm).Where(x=>x.Owner==owner&&x.LeaseUntilUtc>now);
    public async Task<MessengerPollCheckpoint?> Claim(MessengerRealm realm,Guid owner,CancellationToken ct)
    {
        if(!realm.Valid||owner==Guid.Empty)return null;
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO messenger_poll_checkpoints ("Provider","BotId") VALUES ({realm.Provider},{realm.BotId})
            ON CONFLICT ("Provider","BotId") DO NOTHING
            """,ct);
        var now=clock.GetUtcNow().UtcDateTime;var until=now.AddMinutes(2);
        if(await For(realm).Where(x=>x.Owner==owner||x.Owner==null||x.LeaseUntilUtc<=now).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Owner,owner).SetProperty(x=>x.LeaseUntilUtc,until),ct)!=1)return null;
        var row=await Own(realm,owner,now).AsNoTracking().SingleOrDefaultAsync(ct);
        return row is not null&&(row.Cursor is null||MessengerPollingClient.ValidCursor(row.Cursor))?row:null;
    }
    public async Task<bool> Renew(MessengerRealm realm,Guid owner,CancellationToken ct)
    {
        var now=clock.GetUtcNow().UtcDateTime;var until=now.AddMinutes(2);
        return await Own(realm,owner,now).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.LeaseUntilUtc,until),ct)==1;
    }
    public async Task<bool> Save(MessengerRealm realm,Guid owner,string? cursor,CancellationToken ct)
    {
        if(cursor is not null&&!MessengerPollingClient.ValidCursor(cursor))return false;
        var now=clock.GetUtcNow().UtcDateTime;var until=now.AddMinutes(2);
        return await Own(realm,owner,now).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.CursorUpdatedUtc,x=>x.Cursor!=cursor?now:x.CursorUpdatedUtc).SetProperty(x=>x.Cursor,cursor).SetProperty(x=>x.LeaseUntilUtc,until),ct)==1;
    }
    public Task Release(MessengerRealm realm,Guid owner,CancellationToken ct)=>For(realm).Where(x=>x.Owner==owner).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Owner,(Guid?)null).SetProperty(x=>x.LeaseUntilUtc,(DateTime?)null),ct);
}
