using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;
using System.Security.Cryptography;
using System.Security.Claims;
using System.Text;

internal static class RefreshReplaySmoke
{
    // Uses the already guarded, disposable PostgreSQL database in RecoveryPostgresSmoke.
    public static async Task RunPostgres(DbContextOptions<AuthDbContext> dbOptions)
    {
        var options=new AuthorizationOptions { Jwt=new JwtOptions { SecretKey=new string('p',64) }, Session=new SessionPolicy { DetectRefreshReplay=true } };
        var hasher=new VersionedPasswordHasher();
        var jwt=new JwtTokenService(options.Jwt);
        var owner=new User { Login="pg-replay-owner",PasswordHash=hasher.Hash("pg-fixture-password") };
        var other=new User { Login="pg-replay-other",PasswordHash=owner.PasswordHash };
        AuthService Service(AuthDbContext db)=>new(db,hasher,jwt,options,NullLogger<AuthService>.Instance,new DesktopPairing());
        await using(var db=new AuthDbContext(dbOptions))
        {
            db.Users.AddRange(owner,other);
            await db.SaveChangesAsync();
            // Reproduce pre-replay schema on this dedicated fixture only.
            await db.Database.ExecuteSqlRawAsync("DROP TABLE consumed_refresh_tokens");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
        }
        async Task<Models.Autorization.Contracts.Responses.AuthResponse> Login(string login)
        {
            await using var db=new AuthDbContext(dbOptions);
            return await Service(db).LoginAsync(login,"pg-fixture-password",null,null,default)
                ?? throw new Exception("PostgreSQL fixture login failed");
        }
        var initial=await Login(owner.Login);
        var independent=await Login(owner.Login);
        var unrelated=await Login(other.Login);
        var principal=jwt.ValidateToken(initial.AccessToken)!;
        var session=Guid.Parse(principal.FindFirst("mystic_session")!.Value);
        await using(var db=new AuthDbContext(dbOptions))
            if(!await AccountSessionState.IsActiveAsync(db,principal,DateTime.UtcNow,default))
                throw new Exception("Live PostgreSQL session rejected");
        Models.Autorization.Contracts.Responses.AuthResponse?[] rotations;
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await using(var first=new AuthDbContext(dbOptions))
        await using(var second=new AuthDbContext(dbOptions))
        {
            rotations=await Task.WhenAll(
                Service(first).RefreshAsync(initial.RefreshToken,null,null,timeout.Token),
                Service(second).RefreshAsync(initial.RefreshToken,null,null,timeout.Token));
        }
        if(rotations.Count(x=>x is not null)!=1)
            throw new Exception("PostgreSQL concurrent refresh must issue exactly one successor");
        var successor=rotations.Single(x=>x is not null)!;
        await using(var db=new AuthDbContext(dbOptions))
        {
            var hash=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(initial.RefreshToken)));
            if(await db.ConsumedRefreshTokens.CountAsync(x=>x.TokenHash==hash&&x.UserId==owner.Id&&x.SessionId==session)!=1)
                throw new Exception("Concurrent refresh receipt missing or duplicated");
            if(await AccountSessionState.IsActiveAsync(db,principal,DateTime.UtcNow,timeout.Token))
                throw new Exception("Authoritative check accepted revoked PostgreSQL session");
            if(await db.RefreshTokens.AnyAsync(x=>x.SessionId==session))
                throw new Exception("Concurrent replay did not revoke the session");
            if(await Service(db).RefreshAsync(successor.RefreshToken,null,null,timeout.Token)!=null)
                throw new Exception("Revoked PostgreSQL successor accepted");
        }
        await using(var db=new AuthDbContext(dbOptions))
            if(await Service(db).RefreshAsync(independent.RefreshToken,null,null,timeout.Token)==null)
                throw new Exception("Independent PostgreSQL session revoked");
        await using(var db=new AuthDbContext(dbOptions))
            if(await Service(db).RefreshAsync(unrelated.RefreshToken,null,null,timeout.Token)==null)
                throw new Exception("Unrelated PostgreSQL account revoked");
        Console.WriteLine("PostgreSQL refresh replay: additive schema, concurrent rotation, isolated family revocation passed");
    }

    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("auth-replay-");
        try
        {
            var dbOptions=new DbContextOptionsBuilder<AuthDbContext>().UseSqlite("Data Source="+Path.Combine(dir.FullName,"auth.db")).Options;
            var options=new AuthorizationOptions { Jwt=new JwtOptions { SecretKey=new string('s',64) }, Session=new SessionPolicy { DetectRefreshReplay=true } };
            var hasher=new VersionedPasswordHasher();
            var jwt=new JwtTokenService(options.Jwt);
            var owner=new User { Login="replay-owner",PasswordHash=hasher.Hash("fixture-password") };
            var other=new User { Login="replay-other",PasswordHash=owner.PasswordHash };
            await using(var db=new AuthDbContext(dbOptions))
            {
                await db.Database.EnsureCreatedAsync();
                await AccountSecuritySchema.UpgradeAsync(db,default);
                await AccountSecuritySchema.UpgradeAsync(db,default);
                db.Users.AddRange(owner,other);
                await db.SaveChangesAsync();
            }
            AuthService Service(AuthDbContext db)=>new(db,hasher,jwt,options,NullLogger<AuthService>.Instance,new DesktopPairing());
            async Task<Models.Autorization.Contracts.Responses.AuthResponse> Login(string login)
            {
                await using var db=new AuthDbContext(dbOptions);
                return await Service(db).LoginAsync(login,"fixture-password",null,null,default)??throw new Exception("Fixture login failed");
            }
            var initial=await Login(owner.Login);
            var independent=await Login(owner.Login);
            var unrelated=await Login(other.Login);
            var principal=jwt.ValidateToken(initial.AccessToken)!;
            await using(var db=new AuthDbContext(dbOptions))
            {
                var now=DateTime.UtcNow;
                if(!await AccountSessionState.IsActiveAsync(db,principal,now,default))
                    throw new Exception("Live account session rejected");
                var legacyPrincipal=jwt.ValidateToken(jwt.GenerateAccessToken(owner,[]).Token)!;
                var wrongOwner=jwt.ValidateToken(jwt.GenerateAccessToken(other,[],sessionId:Guid.Parse(principal.FindFirst("mystic_session")!.Value)).Token)!;
                var device=new ClaimsPrincipal(new ClaimsIdentity(principal.Claims.Append(new Claim("token_use","device")),"fixture"));
                var duplicate=new ClaimsPrincipal(new ClaimsIdentity(principal.Claims.Append(principal.FindFirst("mystic_session")!),"fixture"));
                foreach(var denied in new[]{legacyPrincipal,wrongOwner,device,duplicate,new ClaimsPrincipal()})
                    if(await AccountSessionState.IsActiveAsync(db,denied,now,default))
                        throw new Exception("Strict session boundary accepted invalid account");
            }
            Models.Autorization.Contracts.Responses.AuthResponse rotated;
            await using(var db=new AuthDbContext(dbOptions))
                rotated=await Service(db).RefreshAsync(initial.RefreshToken,null,null,default)??throw new Exception("First rotation failed");
            await using(var db=new AuthDbContext(dbOptions))
            {
                var oldHash=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(initial.RefreshToken)));
                var receipt=await db.ConsumedRefreshTokens.SingleAsync();
                if(receipt.TokenHash!=oldHash||receipt.UserId!=owner.Id||receipt.SessionId==Guid.Empty)
                    throw new Exception("Invalid replay receipt");
                if(await Service(db).RefreshAsync("unknown-fixture-token",null,null,default)!=null)
                    throw new Exception("Unknown token accepted");
                if(await db.RefreshTokens.CountAsync()!=3)throw new Exception("Unknown token revoked a session");
                if(await Service(db).RefreshAsync(initial.RefreshToken,null,null,default)!=null)
                    throw new Exception("Replayed token accepted");
                if(await AccountSessionState.IsActiveAsync(db,principal,DateTime.UtcNow,default))
                    throw new Exception("Authoritative check accepted revoked SQLite session");
                if(await db.RefreshTokens.CountAsync()!=2||await db.RefreshTokens.AnyAsync(x=>x.SessionId==receipt.SessionId))
                    throw new Exception("Replay did not revoke only the affected session");
            }
            await using(var db=new AuthDbContext(dbOptions))
                if(await Service(db).RefreshAsync(rotated.RefreshToken,null,null,default)!=null)
                    throw new Exception("Revoked successor token accepted");
            await using(var db=new AuthDbContext(dbOptions))
                if(await Service(db).RefreshAsync(independent.RefreshToken,null,null,default)==null)
                    throw new Exception("Other session of same account revoked");
            await using(var db=new AuthDbContext(dbOptions))
                if(await Service(db).RefreshAsync(unrelated.RefreshToken,null,null,default)==null)
                    throw new Exception("Unrelated account revoked");
            // Old clients retain the previous rotation semantics until the flag is enabled.
            options.Session.DetectRefreshReplay=false;
            var legacy=await Login(owner.Login);
            await using(var db=new AuthDbContext(dbOptions))
                if(await Service(db).RefreshAsync(legacy.RefreshToken,null,null,default)==null)
                    throw new Exception("Legacy refresh path broken");
            Console.WriteLine("Refresh replay smoke passed (durability, session isolation, unknown token, rollout flag)");
        }
        finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); try {dir.Delete(true);}catch{} }
    }
}
