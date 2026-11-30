using System.Globalization;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Models.Autorization.Configuration;
using Models.Autorization.Services;
using Models.Autorization.Contracts.Responses;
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
        await ChallengeProvider(options);
    }
    private static async Task ChallengeProvider(DbContextOptions<AuthDbContext> options)
    {
        var protection=new EphemeralDataProtectionProvider();
        var hasher=new VersionedPasswordHasher();
        var authOptions=new AuthorizationOptions{Jwt=new JwtOptions{SecretKey=new string('t',64)}};
        var jwt=new JwtTokenService(authOptions.Jwt);
        var pairing=new DesktopPairing();
        const string realm="mfa-ceremony-fixture";
        const string password="fixture-password";
        var user=new User{Login="mfa-challenge-fixture",PasswordHash=hasher.Hash(password)};
        var factor=new AccountTotpFactor{UserId=user.Id,FactorId=Guid.NewGuid(),Enabled=true};
        var seed=Encoding.ASCII.GetBytes("12345678901234567890");
        var now=DateTimeOffset.UtcNow;
        string Code(DateTimeOffset t)=>Totp.Compute(seed,t.ToUnixTimeSeconds()/30).ToString("D6",CultureInfo.InvariantCulture);
        await using(var db=new AuthDbContext(options))
        {
            db.Users.Add(user);
            factor.ProtectedSeed=new TotpFactorLedger(db,protection,realm).ProtectSeed(user.Id,factor.FactorId,seed);
            db.Set<AccountTotpFactor>().Add(factor);await db.SaveChangesAsync();
        }
        AuthService Service(AuthDbContext db)=>new(db,hasher,jwt,authOptions,NullLogger<AuthService>.Instance,pairing);
        async Task<string?> Begin(DateTimeOffset t,string credential=password)
        {
            await using var db=new AuthDbContext(options);
            return await Service(db).BeginMfaLoginAsync(user.Login,credential,realm,t,default);
        }
        async Task<AuthResponse?> Complete(string challenge,string code,DateTimeOffset t,string context=realm)
        {
            await using var db=new AuthDbContext(options);
            return await Service(db).CompleteMfaLoginAsync(challenge,code,context,protection,t,null,null,default);
        }
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        Require(await Begin(now,"wrong-password")==null,"Wrong password created MFA challenge");
        var challenge=await Begin(now)??throw new Exception("MFA challenge not issued");
        Require(await Begin(now)==null,"Challenge replaced within attempt window");
        await using(var db=new AuthDbContext(options))
        {
            var stored=await db.Set<MfaLoginChallenge>().SingleAsync(x=>x.UserId==user.Id);
            Require(stored.ChallengeHash!=challenge&&!stored.Consumed&&stored.Attempts==0,"Invalid stored challenge");
            Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==user.Id),"Session issued before MFA");
        }
        Require(await Complete(challenge,Code(now),now,"foreign-realm")==null,"Foreign realm completed MFA");
        for(var i=0;i<5;i++)Require(await Complete(challenge,"invalid",now)==null,"Invalid MFA code accepted");
        Require(await Complete(challenge,Code(now),now)==null&&await Begin(now)==null,"Attempt budget bypassed");
        now=now.AddMinutes(6);
        Require(await Complete(challenge,Code(now),now)==null,"Expired challenge accepted");
        challenge=await Begin(now)??throw new Exception("New MFA window unavailable");
        var completed=await Task.WhenAll(Complete(challenge,Code(now),now),Complete(challenge,Code(now),now));
        Require(completed.Count(x=>x!=null)==1,"MFA challenge issued multiple or zero sessions");
        Require(await Complete(challenge,Code(now),now)==null,"Consumed challenge reused");
        await using(var db=new AuthDbContext(options))
            Require(await db.RefreshTokens.CountAsync(x=>x.UserId==user.Id)==1,"MFA session count incorrect");
        now=now.AddMinutes(6);
        challenge=await Begin(now)??throw new Exception("Second MFA window unavailable");
        await using(var db=new AuthDbContext(options))
            await db.Users.Where(x=>x.Id==user.Id).ExecuteUpdateAsync(set=>set.SetProperty(x=>x.PasswordHash,hasher.Hash("new-fixture-password")));
        Require(await Complete(challenge,Code(now),now)==null,"Password change did not invalidate challenge");
        Console.WriteLine("MFA challenge smoke passed (password proof, budget, expiry, concurrent completion and credential change)");
    }
}
