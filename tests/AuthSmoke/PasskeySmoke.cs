using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;

internal static class PasskeySmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("passkey-fixture-");
        try
        {
            var options=new DbContextOptionsBuilder<AuthDbContext>()
                .UseSqlite("Data Source="+Path.Combine(dir.FullName,"auth.db")).Options;
            await using(var db=new AuthDbContext(options))
            {
                await db.Database.EnsureCreatedAsync();
                await AccountSecuritySchema.UpgradeAsync(db,default);
            }
            await RunProvider(options);
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();try{dir.Delete(true);}catch{}}
    }
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        const string realm="passkey-fixture",origin="https://passkey.example.invalid",password="fixture-only-password";
        var hasher=new VersionedPasswordHasher();
        var owner=new User{Login="passkey-fixture-owner",PasswordHash=hasher.Hash(password)};
        var sid=Guid.NewGuid();var second=Guid.NewGuid();var now=DateTimeOffset.UtcNow;
        await using(var db=new AuthDbContext(options))
        {
            db.Users.Add(owner);
            foreach(var session in new[]{sid,second})
                db.RefreshTokens.Add(new RefreshToken{UserId=owner.Id,SessionId=session,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)});
            await db.SaveChangesAsync();
        }
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        Require(PasskeyLedger.ValidOrigin(origin)&&!PasskeyLedger.ValidOrigin("http://passkey.example.invalid")&&
            !PasskeyLedger.ValidOrigin(origin+"/path")&&!PasskeyLedger.ValidOrigin("https://a@passkey.example.invalid"),"Passkey origin policy");
        async Task<PasskeyLedger.Ticket?> Begin(Guid session,bool register=true,string pwd=password,string source=origin)
        {
            await using var db=new AuthDbContext(options);
            return await new PasskeyLedger(db,hasher,realm,source).BeginAsync(owner.Id,session,pwd,register,now,default);
        }
        async Task<bool> Finish(Guid session,Guid id,bool register=true,string source=origin)
        {
            await using var db=new AuthDbContext(options);
            return await new PasskeyLedger(db,hasher,realm,source).CompleteAsync(owner.Id,session,id,password,register,"{}",now,default);
        }
        Require(await Begin(Guid.NewGuid())==null&&await Begin(sid,pwd:"wrong")==null&&
            await Begin(sid,register:false)==null,"Untrusted or empty assertion ceremony");
        var tickets=await Task.WhenAll(Begin(sid),Begin(second));
        Require(tickets.Count(x=>x!=null)==1,"Concurrent passkey ceremony created duplicate windows");
        var ticket=tickets.Single(x=>x!=null)!;
        var active=tickets[0]!=null?sid:second;var inactive=active==sid?second:sid;
        using(var json=JsonDocument.Parse(ticket.OptionsJson))
        {
            var root=json.RootElement;
            Require(root.GetProperty("rp").GetProperty("id").GetString()=="passkey.example.invalid"&&
                root.GetProperty("authenticatorSelection").GetProperty("userVerification").GetString()=="required"&&
                root.GetProperty("authenticatorSelection").GetProperty("residentKey").GetString()=="required",
                "Passkey creation options do not enforce policy");
        }
        Require(!await Finish(inactive,ticket.Id)&&!await Finish(active,ticket.Id,false)&&
            !await Finish(active,ticket.Id,source:"https://other.example.invalid"),"Passkey ceremony context mismatch");
        await using(var db=new AuthDbContext(options))
            Require(await db.Set<PasskeyCeremony>().AnyAsync(x=>x.UserId==owner.Id&&!x.Consumed),"Context mismatch consumed ceremony");
        Require(!await Finish(active,ticket.Id)&&!await Finish(active,ticket.Id)&&await Begin(active)==null,"Invalid response or replay accepted");
        await using(var db=new AuthDbContext(options))
        {
            Require(await db.Set<PasskeyCeremony>().AnyAsync(x=>x.UserId==owner.Id&&x.Consumed&&x.OptionsJson=="")&&
                !await db.Set<AccountPasskey>().AnyAsync(x=>x.UserId==owner.Id)&&
                await db.RefreshTokens.CountAsync(x=>x.UserId==owner.Id)==2,"Invalid passkey changed account state");
        }
        now=now.AddMinutes(6);
        var next=await Begin(active)??throw new Exception("Passkey window did not expire");
        now=now.AddMinutes(3);
        Require(!await Finish(active,next.Id),"Expired passkey ceremony accepted");
        now=now.AddMinutes(3);
        await using(var db=new AuthDbContext(options))
        {
            db.Set<AccountTotpFactor>().Add(new AccountTotpFactor{UserId=owner.Id,FactorId=Guid.NewGuid(),Enabled=true});
            await db.SaveChangesAsync();
        }
        Require(await Begin(active)==null,"Unassured session registered passkey on MFA account");
        Console.WriteLine("Passkey policy smoke passed (RP/UV options, session binding, one-use window, malformed response and MFA gate)");
        await PasskeyCryptoSmoke.RunProvider(options);
    }
}
