using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Services;

internal static class KycLifecycleSmoke
{
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        var user=new User{Login="kyc-lifecycle-owner",PasswordHash="fixture"};
        var other=new User{Login="kyc-lifecycle-other",PasswordHash="fixture"};
        var person=Guid.NewGuid();
        var now=DateTime.UtcNow;
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        await using(var db=new AuthDbContext(options))
        {
            // Dedicated smoke database only: emulate the preceding schema.
            await db.Database.ExecuteSqlRawAsync("DROP TABLE account_kyc_states");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
            db.Users.AddRange(user,other);
            await db.SaveChangesAsync();
            var ledger=new KycLifecycleLedger(db);
            Require((await ledger.ReadAsync(user.Id,now,default))?.State==KycLifecycleLedger.NotStarted&&
                await ledger.ReadAsync(Guid.NewGuid(),now,default)==null,"Unknown or unenrolled user state");
        }
        async Task<T> Call<T>(Func<KycLifecycleLedger,Task<T>> action)
        {
            await using var db=new AuthDbContext(options);
            return await action(new KycLifecycleLedger(db));
        }
        var starts=await Task.WhenAll(Call(l=>l.StartAsync(user.Id,0,now,default)),Call(l=>l.StartAsync(user.Id,0,now,default)));
        Require(starts.Count(x=>x.HasValue)==1,"Concurrent enrollment created duplicate attempts");
        var attempt=starts.Single(x=>x.HasValue)!.Value;
        await KycProviderSmoke.Run(attempt);
        Require((await Call(l=>l.ReadAsync(user.Id,now,default)))?.State==KycLifecycleLedger.Pending,
            "Provider fixture changed Auth lifecycle without reconciliation");
        await using(var db=new AuthDbContext(options))
        {
            Require(!await db.Set<PersonAccountBinding>().AnyAsync(x=>x.UserId==user.Id)&&
                !await db.RefreshTokens.AnyAsync(x=>x.UserId==user.Id),
                "Provider fixture issued identity or session");
        }
        Require(!await Call(l=>l.ResolveVerifiedAsync(user.Id,attempt,1,person,now,now.AddDays(1),default)),
            "Direct pending-to-verified transition accepted");
        Require(!await Call(l=>l.ReviewAsync(other.Id,attempt,1,now,default)),"Cross-account attempt accepted");
        var reviews=await Task.WhenAll(Call(l=>l.ReviewAsync(user.Id,attempt,1,now.AddSeconds(1),default)),
            Call(l=>l.ReviewAsync(user.Id,attempt,1,now.AddSeconds(1),default)));
        Require(reviews.Count(x=>x)==1,"Concurrent review replay accepted");
        Require(!await Call(l=>l.ResolveVerifiedAsync(user.Id,attempt,2,person,now.AddSeconds(2),now.AddDays(1),default)),
            "Verification without canonical binding accepted");
        await using(var db=new AuthDbContext(options))
        {
            db.Set<PersonAccountBinding>().Add(new(){UserId=user.Id,PersonId=person,CreatedUtc=now});
            await db.SaveChangesAsync();
        }
        var verifiedAt=now.AddSeconds(2);var expiry=now.AddMinutes(2);
        Require(!await Call(l=>l.ResolveVerifiedAsync(user.Id,attempt,2,Guid.NewGuid(),verifiedAt,expiry,default))&&
            !await Call(l=>l.ResolveVerifiedAsync(user.Id,attempt,2,person,verifiedAt,verifiedAt,default)),
            "Wrong canonical identity or invalid expiry accepted");
        Require(await Call(l=>l.ResolveVerifiedAsync(user.Id,attempt,2,person,verifiedAt,expiry,default)),
            "Resolved identity failed verification");
        Require((await Call(l=>l.ReadAsync(user.Id,verifiedAt,default)))?.State==KycLifecycleLedger.Verified&&
            (await Call(l=>l.ReadAsync(user.Id,expiry,default)))?.State==KycLifecycleLedger.Expired,
            "Expiry did not fail closed before persistence");
        Require(!await Call(l=>l.ExpireAsync(user.Id,attempt,3,verifiedAt,default))&&
            await Call(l=>l.ExpireAsync(user.Id,attempt,3,expiry,default)),"Expiry transition invalid");
        var retry=await Call(l=>l.StartAsync(user.Id,4,expiry.AddSeconds(1),default))??throw new Exception("Renewal failed");
        Require(retry!=attempt&&!await Call(l=>l.ReviewAsync(user.Id,attempt,5,expiry.AddSeconds(2),default)),
            "Previous attempt accepted after renewal");
        Require(await Call(l=>l.RejectAsync(user.Id,retry,5,expiry.AddSeconds(2),default)),"Rejection failed");
        var third=await Call(l=>l.StartAsync(user.Id,6,expiry.AddSeconds(3),default))??throw new Exception("Retry after rejection failed");
        Require(await Call(l=>l.RevokeAsync(user.Id,third,7,expiry.AddSeconds(4),default))&&
            await Call(l=>l.StartAsync(user.Id,8,expiry.AddSeconds(5),default))==null,
            "Revoked state allowed ordinary restart");
        await using(var db=new AuthDbContext(options))
        {
            Require(await db.Set<PersonAccountBinding>().AnyAsync(x=>x.UserId==user.Id&&x.PersonId==person)&&
                !await db.RefreshTokens.AnyAsync(x=>x.UserId==user.Id),"Lifecycle changed canonical binding or issued session");
        }
        await KycReconciliationSmoke.RunProvider(options);
        Console.WriteLine("KYC lifecycle smoke passed (additive schema, attempt/revision CAS, review, binding, expiry, retry and revocation)");
    }
}
