using System.Globalization;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

internal static class TotpSmoke
{
    public static async Task Run()
    {
        // RFC 6238 SHA1 eight-digit vectors reduced to six digits.
        var seed=Encoding.ASCII.GetBytes("12345678901234567890");
        foreach(var (unix,expected) in new (long,int)[]{
            (59,287082),(1111111109,081804),(1111111111,050471),
            (1234567890,005924),(2000000000,279037),(20000000000,353130)})
            if(Totp.Compute(seed,unix/30)!=expected)
                throw new Exception("RFC 6238 vector mismatch");
        var now=DateTimeOffset.FromUnixTimeSeconds(1234567890);
        string Code(long counter)=>Totp.Compute(seed,counter).ToString("D6",CultureInfo.InvariantCulture);
        var center=now.ToUnixTimeSeconds()/30;
        if(Totp.Match(seed,Code(center),now)!=center||
            Totp.Match(seed,Code(center-1),now)!=center-1||
            Totp.Match(seed,Code(center+1),now)!=center+1||
            Totp.Match(seed,Code(center-2),now)!=null||
            Totp.Match(seed,"１２３４５６",now)!=null||Totp.Match(seed,"12345",now)!=null)
            throw new Exception("TOTP window or format mismatch");
        var dir=Directory.CreateTempSubdirectory("totp-fixture-");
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
        var protection=new EphemeralDataProtectionProvider();
        var owner=new User{Login="totp-fixture-owner",PasswordHash="fixture"};
        var other=new User{Login="totp-fixture-other",PasswordHash="fixture"};
        var seed=Encoding.ASCII.GetBytes("12345678901234567890");
        var now=DateTimeOffset.FromUnixTimeSeconds(1234567890);
        var counter=now.ToUnixTimeSeconds()/30;
        string Code(long n)=>Totp.Compute(seed,n).ToString("D6",CultureInfo.InvariantCulture);
        var factor=new AccountTotpFactor{UserId=owner.Id,FactorId=Guid.NewGuid(),Enabled=true};
        await using(var db=new AuthDbContext(options))
        {
            db.Users.AddRange(owner,other);await db.SaveChangesAsync();
            var ledger=new TotpFactorLedger(db,protection,"fixture-realm");
            factor.ProtectedSeed=ledger.ProtectSeed(owner.Id,factor.FactorId,seed);
            if(factor.ProtectedSeed==Convert.ToBase64String(seed))
                throw new Exception("TOTP seed persisted without protection");
            db.Set<AccountTotpFactor>().AddRange(factor,new AccountTotpFactor{
                UserId=other.Id,FactorId=Guid.NewGuid(),Enabled=true,ProtectedSeed=factor.ProtectedSeed});
            await db.SaveChangesAsync();
        }
        async Task<bool> Verify(Guid id,string code,DateTimeOffset time,string realm="fixture-realm",IDataProtectionProvider? keys=null)
        {
            await using var db=new AuthDbContext(options);
            return await new TotpFactorLedger(db,keys??protection,realm).VerifyAndConsumeAsync(id,code,time,default);
        }
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        Require(!await Verify(other.Id,Code(counter),now),"Copied factor seed accepted for another account");
        Require(!await Verify(owner.Id,Code(counter),now,"foreign-realm"),"Foreign realm accepted");
        Require(!await Verify(owner.Id,Code(counter),now,keys:new EphemeralDataProtectionProvider()),"Wrong protection key accepted");
        Require(!await Verify(owner.Id,"nototp",now),"Invalid code accepted");
        var concurrent=await Task.WhenAll(Verify(owner.Id,Code(counter),now),Verify(owner.Id,Code(counter),now));
        Require(concurrent.Count(x=>x)==1,"Concurrent TOTP verification must consume exactly once");
        Require(!await Verify(owner.Id,Code(counter),now),"Consumed code accepted in another context");
        Require(!await Verify(owner.Id,Code(counter-1),now),"Older counter accepted");
        Require(await Verify(owner.Id,Code(counter+1),now),"New valid counter denied");
        await using(var db=new AuthDbContext(options))
            await db.Set<AccountTotpFactor>().Where(x=>x.UserId==owner.Id)
                .ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Enabled,false));
        Require(!await Verify(owner.Id,Code(counter+2),now.AddSeconds(60)),"Disabled factor accepted");
        await using(var db=new AuthDbContext(options))
        {
            await db.Set<AccountTotpFactor>().Where(x=>x.UserId==owner.Id)
                .ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Enabled,true));
            await db.Users.Where(x=>x.Id==owner.Id).ExecuteUpdateAsync(set=>set.SetProperty(x=>x.IsActive,false));
        }
        Require(!await Verify(owner.Id,Code(counter+2),now.AddSeconds(60)),"Inactive account accepted");
        Console.WriteLine("TOTP smoke passed (encrypted seed binding, replay, concurrency and disabled factor/account)");
    }
}
