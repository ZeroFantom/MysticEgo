using System.Globalization;
using System.Security.Cryptography;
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
        // RFC 4226 Appendix D validates the library's six-digit HOTP profile.
        var hotpVectors=new[]{755224,287082,359152,969429,338314,254676,287922,162583,399871,520489};
        for(var i=0;i<hotpVectors.Length;i++)
            if(Totp.Compute(seed,i)!=hotpVectors[i])throw new Exception("RFC 4226 vector mismatch");
        if(Totp.Match(seed,"755224",DateTimeOffset.UnixEpoch)!=0||
            Totp.Match(seed,"755224",DateTimeOffset.UnixEpoch.AddSeconds(-1))!=null)
            throw new Exception("Epoch boundary regression");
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
        await EnrollmentProvider(options);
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
        await using(var db=new AuthDbContext(options))
            Require(await Service(db).LoginAsync(user.Login,password,null,null,default)==null,"Password-only login bypassed MFA");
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
        var issued=completed.Single(x=>x!=null)!;
        var principal=jwt.ValidateToken(issued.AccessToken)??throw new Exception("MFA token invalid");
        var legacy=jwt.ValidateToken(jwt.GenerateAccessToken(user,[]).Token)??throw new Exception("Legacy fixture token invalid");
        var staleRaw="stale-fixture-"+Guid.NewGuid().ToString("N");
        var staleHash=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(staleRaw)));
        var staleSid=Guid.NewGuid();
        var verifier=Guid.NewGuid().ToString("N")+Guid.NewGuid().ToString("N");
        var proof=DesktopPairing.Hash(verifier);
        await using(var db=new AuthDbContext(options))
        {
            Require(await AccountSessionState.IsActiveAsync(db,principal,DateTime.UtcNow,default),"MFA session not active");
            Require(!await AccountSessionState.IsActiveAsync(db,legacy,DateTime.UtcNow,default),"Legacy session accepted");
            var persisted=await db.RefreshTokens.SingleAsync(x=>x.UserId==user.Id);
            Require(persisted.MfaFactorId==factor.FactorId,"MFA assurance not persisted");
            db.RefreshTokens.Add(new RefreshToken{UserId=user.Id,SessionId=staleSid,Token=staleHash,ExpiresAt=DateTime.UtcNow.AddDays(1)});
            await db.SaveChangesAsync();
            var stale=jwt.ValidateToken(jwt.GenerateAccessToken(user,[],sessionId:staleSid).Token)!;
            Require(!await AccountSessionState.IsActiveAsync(db,stale,DateTime.UtcNow,default),"Unassured session accepted");
            Require(await Service(db).ApproveDesktopAsync(issued.RefreshToken,proof,default)==null,"MFA account approved unsupported desktop handoff");
            Require(await Service(db).RefreshAsync(staleRaw,null,null,default)==null,"Unassured refresh bypassed MFA");
        }
        var grant=pairing.Create(user.Id,staleHash,proof,DateTimeOffset.UtcNow)??throw new Exception("Desktop fixture grant unavailable");
        await using(var db=new AuthDbContext(options))
            Require(await Service(db).RedeemDesktopAsync(grant,verifier,null,null,default)==null,"Old desktop grant bypassed MFA");
        AuthResponse renewed;
        await using(var db=new AuthDbContext(options))
            renewed=await Service(db).RefreshAsync(issued.RefreshToken,null,null,default)??throw new Exception("Assured refresh denied");
        await using(var db=new AuthDbContext(options))
        {
            var refreshed=jwt.ValidateToken(renewed.AccessToken)!;
            Require(await AccountSessionState.IsActiveAsync(db,refreshed,DateTime.UtcNow,default),"Assurance lost on refresh");
        }

        now=now.AddMinutes(6);
        challenge=await Begin(now)??throw new Exception("Second MFA window unavailable");
        await using(var db=new AuthDbContext(options))
            await db.Users.Where(x=>x.Id==user.Id).ExecuteUpdateAsync(set=>set.SetProperty(x=>x.PasswordHash,hasher.Hash("new-fixture-password")));
        Require(await Complete(challenge,Code(now),now)==null,"Password change did not invalidate challenge");
        await using(var db=new AuthDbContext(options))
        {
            await db.Set<AccountTotpFactor>().Where(x=>x.UserId==user.Id).ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Enabled,false),default);
            Require(await Service(db).LoginAsync(user.Login,"new-fixture-password",null,null,default)==null,"Retirement downgraded account to password only");
            Require(await Service(db).RefreshAsync(renewed.RefreshToken,null,null,default)==null,"Retired factor refresh accepted");
            Require(!await AccountSessionState.IsActiveAsync(db,jwt.ValidateToken(renewed.AccessToken)!,DateTime.UtcNow,default),"Retired factor session active");
        }
        Console.WriteLine("MFA session policy smoke passed (password bypass, unassured refresh, desktop grant, assured rotation and retirement)");
        Console.WriteLine("MFA challenge smoke passed (password proof, budget, expiry, concurrent completion and credential change)");
    }
    private static async Task EnrollmentProvider(DbContextOptions<AuthDbContext> options)
    {
        var protection=new EphemeralDataProtectionProvider();
        var hasher=new VersionedPasswordHasher();
        const string realm="totp-enrollment-fixture",password="fixture-enrollment-password";
        var user=new User{Login="totp-enrollment-owner",PasswordHash=hasher.Hash(password)};
        var other=new User{Login="totp-enrollment-other",PasswordHash=user.PasswordHash};
        var session=Guid.NewGuid();var second=Guid.NewGuid();var unrelated=Guid.NewGuid();
        var now=DateTimeOffset.UtcNow;
        await using(var db=new AuthDbContext(options))
        {
            db.Users.AddRange(user,other);
            db.RefreshTokens.AddRange(new RefreshToken{UserId=user.Id,SessionId=session,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)},
                new RefreshToken{UserId=user.Id,SessionId=second,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)},
                new RefreshToken{UserId=other.Id,SessionId=unrelated,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)});
            await db.SaveChangesAsync();
        }
        async Task<TotpEnrollmentLedger.Setup?> Begin(Guid sid,string credential=password)
        {
            await using var db=new AuthDbContext(options);
            return await new TotpEnrollmentLedger(db,protection,hasher,realm).BeginAsync(user.Id,sid,credential,now,default);
        }
        async Task<bool> Confirm(Guid sid,Guid factor,string code,string credential=password,string context=realm)
        {
            await using var db=new AuthDbContext(options);
            return await new TotpEnrollmentLedger(db,protection,hasher,context).ConfirmAsync(user.Id,sid,factor,credential,code,now,default);
        }
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        byte[] Decode(string value)
        {
            const string alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
            var bytes=new List<byte>();var bits=0;var buffer=0;
            foreach(var c in value)
            {
                var digit=alphabet.IndexOf(c);
                if(digit<0)throw new Exception("Invalid Base32 seed");
                buffer=(buffer<<5)|digit;bits+=5;
                if(bits>=8){bits-=8;bytes.Add((byte)(buffer>>bits));}
                buffer&=(1<<bits)-1;
            }
            return bytes.ToArray();
        }
        string Code(TotpEnrollmentLedger.Setup setup)
        {
            var seed=Decode(setup.SecretBase32);
            Require(seed.Length==Totp.SeedBytes,"Enrollment seed size");
            return Totp.Compute(seed,now.ToUnixTimeSeconds()/30).ToString("D6",CultureInfo.InvariantCulture);
        }
        Require(await Begin(unrelated)==null&&await Begin(session,"wrong-password")==null,"Foreign session or wrong password created enrollment");
        var first=await Begin(session)??throw new Exception("Enrollment not prepared");
        Require(await Begin(second)==null,"Pending enrollment overwritten by another session");
        await using(var db=new AuthDbContext(options))
        {
            var stored=await db.Set<TotpEnrollment>().SingleAsync(x=>x.UserId==user.Id);
            Require(stored.ProtectedSeed!=first.SecretBase32&&!await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==user.Id),"Unconfirmed factor activated");
        }
        Require(!await Confirm(second,first.FactorId,Code(first))&&!await Confirm(session,first.FactorId,Code(first),context:"foreign"),"Enrollment context bypass");
        for(var i=0;i<5;i++)Require(!await Confirm(session,first.FactorId,"invalid"),"Invalid setup code accepted");
        Require(!await Confirm(session,first.FactorId,Code(first))&&await Begin(session)==null,"Enrollment attempt budget bypass");
        now=now.AddMinutes(6);
        Require(!await Confirm(session,first.FactorId,Code(first)),"Expired enrollment accepted");
        var setup=await Begin(session)??throw new Exception("New enrollment window unavailable");
        var code=Code(setup);
        var authOptions=new AuthorizationOptions{Jwt=new JwtOptions{SecretKey=new string('q',64)}};
        var jwt=new JwtTokenService(authOptions.Jwt);
        async Task<AuthResponse?> ConcurrentPasswordLogin()
        {
            await using var db=new AuthDbContext(options);
            var auth=new AuthService(db,hasher,jwt,authOptions,NullLogger<AuthService>.Instance,new DesktopPairing());
            return await auth.LoginAsync(user.Login,password,null,null,default);
        }
        // Any login ordered before activation must be revoked by activation; any ordered after
        // activation must be denied. No password-only session may survive either ordering.
        var racingLogin=Task.Run(ConcurrentPasswordLogin);
        var results=await Task.WhenAll(Confirm(session,setup.FactorId,code),Confirm(session,setup.FactorId,code));
        var racingResult=await racingLogin;
        Require(results.Count(x=>x)==1,"Concurrent enrollment did not activate exactly once");
        await using(var db=new AuthDbContext(options))
        {
            var active=await db.Set<AccountTotpFactor>().SingleAsync(x=>x.UserId==user.Id);
            var pending=await db.Set<TotpEnrollment>().SingleAsync(x=>x.UserId==user.Id);
            Require(active.Enabled&&active.FactorId==setup.FactorId&&pending.Consumed&&pending.ProtectedSeed=="","Invalid committed enrollment");
            Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==user.Id)&&await db.RefreshTokens.AnyAsync(x=>x.UserId==other.Id),"Session revocation isolation failed");
            if(racingResult is not null)
                Require(!await AccountSessionState.IsActiveAsync(db,jwt.ValidateToken(racingResult.AccessToken)!,DateTime.UtcNow,default),"Password login racing MFA activation survived");
            Require(!await new TotpFactorLedger(db,protection,realm).VerifyAndConsumeAsync(user.Id,code,now,default),"Setup code reused at login");
            db.RefreshTokens.Add(new RefreshToken{UserId=user.Id,SessionId=session,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)});
            await db.SaveChangesAsync();
        }
        now=now.AddMinutes(6);
        Require(await Begin(session)==null,"Existing MFA factor replaced by enrollment");
        Console.WriteLine("MFA enrollment smoke passed (session binding, attempt budget, confirmation, replay and isolated session revocation)");
        async Task<bool> Retire(Guid sid,Guid factor,string code,string credential=password,string context=realm)
        {
            await using var db=new AuthDbContext(options);
            return await new TotpLifecycleLedger(db,protection,hasher,context).RetireAsync(user.Id,sid,factor,credential,code,now,default);
        }
        // Enrollment created a new test session; use a different counter than the setup code.
        await using(var db=new AuthDbContext(options))
        {
            db.RefreshTokens.Add(new RefreshToken{UserId=user.Id,SessionId=second,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)});
            await db.SaveChangesAsync();
        }
        Require(!await Retire(unrelated,setup.FactorId,Code(setup))&&
            !await Retire(session,Guid.NewGuid(),Code(setup)),"Foreign session or factor retired MFA");
        Require(!await Retire(session,setup.FactorId,Code(setup),"wrong-password"),"Wrong password retired MFA");
        Require(!await Retire(session,setup.FactorId,Code(setup),context:"foreign"),"Foreign realm retired MFA");
        for(var i=0;i<3;i++)
            Require(!await Retire(i%2==0?session:second,setup.FactorId,"invalid"),"Invalid retirement code accepted");
        Require(!await Retire(second,setup.FactorId,Code(setup)),"Attempt limit bypassed through another session");
        await using(var db=new AuthDbContext(options))
        {
            var window=await db.Set<MfaLifecycleWindow>().SingleAsync(x=>x.UserId==user.Id);
            Require(window.Attempts==5&&await db.Set<AccountTotpFactor>().AnyAsync(x=>x.UserId==user.Id&&x.Enabled),"Invalid retirement budget or state");
            Require(await db.RefreshTokens.CountAsync(x=>x.UserId==user.Id)==2,"Failed retirement revoked sessions");
        }
        now=now.AddMinutes(6);
        var retireCode=Code(setup);
        var retired=await Task.WhenAll(Retire(session,setup.FactorId,retireCode),Retire(second,setup.FactorId,retireCode));
        Require(retired.Count(x=>x)==1,"Concurrent retirement did not succeed exactly once");
        await using(var db=new AuthDbContext(options))
        {
            var state=await db.Set<AccountTotpFactor>().SingleAsync(x=>x.UserId==user.Id);
            Require(!state.Enabled&&state.FactorId==setup.FactorId&&state.ProtectedSeed=="","Retired factor lost tombstone or retained secret");
            Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==user.Id)&&await db.RefreshTokens.AnyAsync(x=>x.UserId==other.Id),"Retirement session isolation failed");
            Require(!await new TotpFactorLedger(db,protection,realm).VerifyAndConsumeAsync(user.Id,Code(setup),now,default),"Retired factor usable");
            db.RefreshTokens.Add(new RefreshToken{UserId=user.Id,SessionId=session,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)});
            await db.SaveChangesAsync();
        }
        now=now.AddMinutes(6);
        Require(await Begin(session)==null&&!await Retire(session,setup.FactorId,Code(setup)),"Retired factor silently replaced or reused");
        Console.WriteLine("MFA lifecycle smoke passed (password and session binding, shared attempt budget, atomic retirement and tombstone)");
    }
}
