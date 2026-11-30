using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;
using System.Security.Cryptography;
using System.Text;

internal static class RefreshReplaySmoke
{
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
