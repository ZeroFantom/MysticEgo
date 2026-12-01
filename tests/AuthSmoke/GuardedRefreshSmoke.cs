using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;
using Npgsql;

internal static class GuardedRefreshSmoke
{
    public static async Task Run(NpgsqlDataSource admin,NpgsqlDataSource mutator)
    {
        const string realm="guarded-refresh-fixture";
        await using(var cmd=admin.CreateCommand("INSERT INTO recovery_authority.realm_state VALUES ('guarded-refresh-fixture',0,NULL)"))
            await cmd.ExecuteNonQueryAsync();
        var dir=Directory.CreateTempSubdirectory("guarded-refresh-").FullName;
        try
        {
            var options=new DbContextOptionsBuilder<AuthDbContext>().UseSqlite(
                new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder{DataSource=Path.Combine(dir,"auth.db"),Pooling=false}.ConnectionString).Options;
            var config=new AuthorizationOptions{Jwt=new JwtOptions{SecretKey=new string('x',64)},Session=new SessionPolicy{DetectRefreshReplay=true}};
            var hasher=new VersionedPasswordHasher();var jwt=new JwtTokenService(config.Jwt);
            var user=new User{Login="guarded-refresh-user",PasswordHash=hasher.Hash("fixture-password")};
            AuthService Service(AuthDbContext db)=>new(db,hasher,jwt,config,NullLogger<AuthService>.Instance,new DesktopPairing());
            await using(var db=new AuthDbContext(options))
            {
                await db.Database.EnsureCreatedAsync();
                db.Users.Add(user);await db.SaveChangesAsync();
            }
            async Task<Models.Autorization.Contracts.Responses.AuthResponse> Login()
            {
                await using var db=new AuthDbContext(options);
                return await Service(db).LoginAsync(user.Login,"fixture-password",null,null,default)??throw new Exception("Fixture login failed.");
            }
            var guard=new AuthRecoveryMutationGuard(mutator,realm);
            // Construct the DI-equivalent guarded service and issue an actual password session.
            Models.Autorization.Contracts.Responses.AuthResponse first;
            await using(var db=new AuthDbContext(options))
            {
                var guardedService=new AuthService(db,hasher,jwt,config,NullLogger<AuthService>.Instance,new DesktopPairing(),guard);
                first=await guardedService.LoginAsync(user.Login,"fixture-password",null,null,default)
                    ??throw new Exception("Guarded password session failed.");
                if(!await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.Kind=="password-session"&&x.Realm==realm))
                    throw new Exception("Guarded password session receipt missing.");
            }
            var independent=await Login();
            var rotation=Guid.NewGuid();var replay=Guid.NewGuid();
            Models.Autorization.Contracts.Responses.AuthResponse next;
            await using(var db=new AuthDbContext(options))
                next=await Service(db).RefreshGuardedAsync(first.RefreshToken,null,null,guard,rotation,default)
                    ??throw new Exception("Guarded rotation failed.");
            await using(var db=new AuthDbContext(options))
                if(await Service(db).RefreshGuardedAsync(first.RefreshToken,null,null,guard,replay,default)!=null)
                    throw new Exception("Replay issued credentials.");
            await using(var db=new AuthDbContext(options))
            {
                if(await Service(db).RefreshGuardedAsync(next.RefreshToken,null,null,guard,Guid.NewGuid(),default)!=null)
                    throw new Exception("Revoked successor accepted.");
                if(await db.RefreshTokens.CountAsync()!=1||
                    !await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==rotation&&x.Kind=="refresh-rotation")||
                    !await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==replay&&x.Kind=="refresh-replay"))
                    throw new Exception("Missing receipt or cross-session revocation.");
            }
            await using(var db=new AuthDbContext(options))
                if(await Service(db).RefreshGuardedAsync(independent.RefreshToken,null,null,guard,Guid.NewGuid(),default)==null)
                    throw new Exception("Independent session revoked.");
            var registered=new User{Id=Guid.NewGuid(),Login="guarded-signup-fixture",PasswordHash=hasher.Hash("fixture-password"),IsActive=true,CreatedAt=DateTime.UtcNow};
            var signup=Guid.NewGuid();
            await using(var db=new AuthDbContext(options))
                if(!await new GuardedAccountRegistration(db).RegisterAsync(registered,"terms-v1","privacy-v1","license-v1","1",
                    ["browser-control"],guard,signup,default))throw new Exception("Guarded signup denied.");
            await using(var db=new AuthDbContext(options))
            {
                if(await db.UserRoles.AnyAsync(x=>x.UserId==registered.Id)||
                    await db.AccountFeatureConsents.CountAsync(x=>x.UserId==registered.Id)!=9||
                    !await db.AccountFeatureConsents.AnyAsync(x=>x.UserId==registered.Id&&x.Scope=="browser-control"&&x.Enabled)||
                    !await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==signup&&x.Kind=="public-registration"))
                    throw new Exception("Signup atomic receipt, consent or role boundary failed.");
            }
            Models.Autorization.Contracts.Responses.AuthResponse login;
            await using(var db=new AuthDbContext(options))
                login=await Service(db).LoginAsync(registered.Login,"fixture-password",null,null,default)??throw new Exception("Signup login failed.");
            var session=Guid.Parse(jwt.ValidateToken(login.AccessToken)!.FindFirst("mystic_session")!.Value);
            var challenge=Guid.NewGuid();var subject=new string('a',64);
            await using(var db=new AuthDbContext(options))
                if(await new GuardedVerifiedPhoneLink(db,hasher).LinkAsync(registered.Id,Guid.NewGuid(),challenge,subject,"fixture-password",guard,default)!=ExternalIdentityLinkResult.Unavailable)
                    throw new Exception("Foreign session accepted.");
            await using(var db=new AuthDbContext(options))
                if(await new GuardedVerifiedPhoneLink(db,hasher).LinkAsync(registered.Id,session,challenge,subject,"fixture-password",guard,default)!=ExternalIdentityLinkResult.Linked)
                    throw new Exception("Verified fixture phone link failed.");
            await using(var db=new AuthDbContext(options))
            {
                if(await new GuardedVerifiedPhoneLink(db,hasher).LinkAsync(registered.Id,session,challenge,subject,"fixture-password",guard,default)!=ExternalIdentityLinkResult.Unavailable||
                    !await db.Set<AuthRecoveryMutationReceipt>().AnyAsync(x=>x.OperationId==challenge&&x.Kind=="verified-phone-link"))
                    throw new Exception("Phone replay or receipt failure.");
            }
            Console.WriteLine("Guarded refresh/signup/phone smoke passed (independent PostgreSQL authority, rotation, replay, receipts and session isolation).");
        }
        finally{Directory.Delete(dir,true);}
    }
}
