using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Api.Auth;
using Api.Auth.Controllers;
using Api.Auth.Middleware;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Server.Kestrel.Https;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Configuration;
using Models.Autorization.Contracts.Responses;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Extensions;
using Models.Autorization.Security;
using Models.Autorization.Services;
using Npgsql;

internal static class GuardedAuthHttpSmoke
{
    // Real loopback HTTPS/JWT/MVC/rate limiting and independent PostgreSQL LOGIN.
    // The local Auth database is disposable SQLite. TLS trust is fixture-only.
    // This is not the full production Program/installer or external-provider suite.
    public static async Task Run(NpgsqlDataSource admin,NpgsqlDataSource mutator)
    {
        const string realm="guarded-http-fixture",password="fixture-long-password-2026!";
        var directory=Directory.CreateTempSubdirectory("guarded-auth-http-");
        async Task Exec(string sql){await using var cmd=admin.CreateCommand(sql);await cmd.ExecuteNonQueryAsync();}
        await Exec("INSERT INTO recovery_authority.realm_state VALUES ('guarded-http-fixture',0,NULL)");
        try
        {
            using var rsa=RSA.Create(2048);
            var request=new CertificateRequest("CN=localhost",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            using var cert=request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddHours(1));
            var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            builder.WebHost.ConfigureKestrel(k=>k.Listen(IPAddress.Loopback,0,listen=>listen.UseHttps(cert)));
            builder.Configuration.AddInMemoryCollection(new Dictionary<string,string?>{
                ["Authorization:Recovery:GuardUserAndRoleMutations"]="true",
                ["AuditRegistration:Terms:Version"]="terms-v1",
                ["AuditRegistration:Terms:Url"]="https://example.invalid/terms",
                ["AuditRegistration:Privacy:Version"]="privacy-v1",
                ["AuditRegistration:Privacy:Url"]="https://example.invalid/privacy"});
            var options=new AuthorizationOptions{
                ConnectionString=new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder{
                    DataSource=Path.Combine(directory.FullName,"auth.db"),Pooling=false}.ConnectionString,
                Jwt=new JwtOptions{SecretKey=Convert.ToHexString(RandomNumberGenerator.GetBytes(32))},
                Session=new SessionPolicy{DetectRefreshReplay=true}};
            builder.Services.AddAuthorizationFramework(options);
            builder.Services.AddScoped<AuthService>();
            builder.Services.AddSingleton<MobileAgentRequests>();
            builder.Services.AddSingleton(sp=>new GuardedAccountMutations(mutator,realm,sp.GetRequiredService<IServiceScopeFactory>()));
            builder.Services.AddScoped(_=>new AuthRecoveryMutationGuard(mutator,realm));
            builder.Services.AddControllers(o=>o.AddToolAuthorizationFilter()).AddApplicationPart(typeof(AuthController).Assembly);
            builder.Services.AddRateLimiter(o=>{
                o.RejectionStatusCode=429;
                Api.Auth.Program.ConfigureAccountLimits(o);
                foreach(var name in new[]{"audit-signup","external-link","dark-identity-pilot","messenger-webhook"})
                    o.AddFixedWindowLimiter(name,x=>{x.PermitLimit=100;x.Window=TimeSpan.FromMinutes(1);x.QueueLimit=0;});
            });
            await using var app=builder.Build();
            var guard=new AuthRecoveryMutationGuard(mutator,realm);
            if(!await guard.OpenRuntimeWindowAsync(Guid.NewGuid()))throw new Exception("HTTP fixture runtime window denied.");
            await using(var scope=app.Services.CreateAsyncScope())
                await scope.ServiceProvider.GetRequiredService<AuthDbContext>().Database.EnsureCreatedAsync();
            app.UseMiddleware<ExceptionHandlingMiddleware>();
            app.UseRouting();app.UseRateLimiter();app.UseAuthentication();app.UseAuthorization();
            app.MapControllers();app.MapAuditRegistration();
            await app.StartAsync();
            var url=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            using var http=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false,UseCookies=false,
                ServerCertificateCustomValidationCallback=(_,presented,_,_)=>presented is not null&&
                    CryptographicOperations.FixedTimeEquals(presented.GetCertHash(HashAlgorithmName.SHA256),cert.GetCertHash(HashAlgorithmName.SHA256))})
                {BaseAddress=new Uri(url),Timeout=TimeSpan.FromSeconds(15)};
            async Task<HttpResponseMessage> Call(HttpMethod method,string path,object? body=null,string? bearer=null)
            {
                using var msg=new HttpRequestMessage(method,path);
                if(body is not null)msg.Content=JsonContent.Create(body);
                if(bearer is not null)msg.Headers.Authorization=new AuthenticationHeaderValue("Bearer",bearer);
                return await http.SendAsync(msg);
            }
            void Check(bool ok,string detail){if(!ok)throw new Exception("Guarded Auth HTTPS: "+detail);}
            async Task Expect(HttpMethod method,string path,HttpStatusCode expected,object? body=null,string? bearer=null)
            {
                using var response=await Call(method,path,body,bearer);
                Check(response.StatusCode==expected,path+" expected "+expected+" got "+response.StatusCode);
            }
            object Signup(string login,string terms="terms-v1")=>new{login,password,nickname=login,
                termsVersion=terms,privacyVersion="privacy-v1",licenseVersion="polyform-noncommercial-1.0.0",
                permissionPolicyVersion="1",enabledScopes=new[]{"browser-control"}};
            async Task<AuthResponse> Login(string login)
            {
                using var response=await Call(HttpMethod.Post,"/api/auth/login",new{login,password});
                Check(response.StatusCode==HttpStatusCode.OK&&response.Headers.CacheControl?.NoStore==true,"login or no-store");
                return await response.Content.ReadFromJsonAsync<AuthResponse>()??throw new Exception("Missing fixture tokens.");
            }
            async Task<HttpStatusCode> Validate(string token)
            {using var response=await Call(HttpMethod.Get,"/api/auth/sessions/validate",bearer:token);return response.StatusCode;}
            var jwt=new JwtTokenService(options.Jwt);
            Guid Session(AuthResponse pair)=>Guid.Parse(jwt.ValidateToken(pair.AccessToken)!.FindFirst("mystic_session")!.Value);
            await Expect(HttpMethod.Post,"/api/auth/audit/register",HttpStatusCode.BadRequest,Signup("http-wrong-terms","old"));
            await Expect(HttpMethod.Post,"/api/auth/audit/register",HttpStatusCode.Created,Signup("http-owner"));
            await Expect(HttpMethod.Post,"/api/auth/audit/register",HttpStatusCode.Created,Signup("http-other"));
            await Expect(HttpMethod.Post,"/api/auth/audit/register",HttpStatusCode.Conflict,Signup("http-owner"));
            await Expect(HttpMethod.Post,"/api/auth/login",HttpStatusCode.Unauthorized,new{login="http-owner",password="wrong"});
            var owner=await Login("http-owner");var independent=await Login("http-owner");var other=await Login("http-other");
            Check(await Validate(owner.AccessToken)==HttpStatusCode.NoContent,"live session rejected");
            await Expect(HttpMethod.Get,"/api/auth/sessions/validate",HttpStatusCode.Unauthorized);
            await Expect(HttpMethod.Post,$"/api/auth/sessions/{Session(other):D}/revoke",HttpStatusCode.NotFound,bearer:owner.AccessToken);
            Check(await Validate(other.AccessToken)==HttpStatusCode.NoContent,"cross-account revocation");
            var legacy=jwt.GenerateAccessToken(new User{Id=owner.User.Id,Login="http-owner",CreatedAt=DateTime.UtcNow},Array.Empty<string>()).Token;
            Check(await Validate(legacy)==HttpStatusCode.Unauthorized,"session-less legacy token accepted");
            using(var response=await Call(HttpMethod.Post,"/api/auth/refresh",new{refreshToken=owner.RefreshToken}))
            {
                Check(response.StatusCode==HttpStatusCode.OK&&response.Headers.CacheControl?.NoStore==true,"refresh or no-store");
                var successor=await response.Content.ReadFromJsonAsync<AuthResponse>()??throw new Exception("Missing successor.");
                await Expect(HttpMethod.Post,"/api/auth/refresh",HttpStatusCode.Unauthorized,new{refreshToken=owner.RefreshToken});
                Check(await Validate(successor.AccessToken)==HttpStatusCode.Unauthorized,"replayed successor remained active");
                Check(await Validate(independent.AccessToken)==HttpStatusCode.NoContent,"independent session revoked by replay");
            }
            // Exercise the real guarded mobile controller, not just its lifecycle service.
            const string mobilePath="/api/auth/mobile-agent";
            async Task<string> Ticket(string token)
            {
                using var response=await Call(HttpMethod.Post,mobilePath+"/ticket",new{consent=true},token);
                Check(response.StatusCode==HttpStatusCode.OK,"mobile ticket denied");
                using var json=System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                return json.RootElement.GetProperty("code").GetString()??throw new Exception("Missing mobile ticket");
            }
            object Enrollment(string code)=>new{code,name="HTTP fixture",os="Android",consent=true};
            var code=await Ticket(independent.AccessToken);
            Guid mobileId;string mobileSecret;
            using(var response=await Call(HttpMethod.Post,mobilePath+"/enroll",Enrollment(code)))
            {
                Check(response.StatusCode==HttpStatusCode.OK,"mobile enrollment denied");
                using var json=System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                mobileId=json.RootElement.GetProperty("id").GetGuid();
                mobileSecret=json.RootElement.GetProperty("secret").GetString()??throw new Exception("Missing mobile secret");
                Check(MobileAgentRequests.ValidSecret(mobileSecret),"invalid mobile credential");
            }
            await Expect(HttpMethod.Post,mobilePath+"/enroll",HttpStatusCode.Unauthorized,Enrollment(code));
            await Expect(HttpMethod.Post,mobilePath+"/revoke",HttpStatusCode.NotFound,new{id=mobileId},other.AccessToken);
            await Expect(HttpMethod.Post,mobilePath+"/revoke",HttpStatusCode.NoContent,new{id=mobileId},independent.AccessToken);
            await Expect(HttpMethod.Post,mobilePath+"/revoke",HttpStatusCode.NotFound,new{id=mobileId},independent.AccessToken);
            using(var poll=new HttpRequestMessage(HttpMethod.Post,mobilePath+"/poll"))
            {
                poll.Headers.Add("X-Mystic-Agent-Key",mobileSecret);
                poll.Content=JsonContent.Create(new{id=mobileId});
                using var response=await http.SendAsync(poll);
                Check(response.StatusCode==HttpStatusCode.Unauthorized,"revoked mobile credential still accepted");
            }
            var managedId=Guid.NewGuid();
            var managedSecret=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            await using(var scope=app.Services.CreateAsyncScope())
            {
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                db.ManagedIdentities.Add(new ManagedIdentity{Id=managedId,Name="HTTP device fixture",Kind="agent",
                    SecretHash=BCrypt.Net.BCrypt.HashPassword(managedSecret)});
                await db.SaveChangesAsync();
            }
            object DeviceCredentials(string secret)=>new{identityId=managedId,secret};
            await Expect(HttpMethod.Post,"/api/identities/token",HttpStatusCode.Unauthorized,DeviceCredentials("wrong"));
            using(var response=await Call(HttpMethod.Post,"/api/identities/token",DeviceCredentials(managedSecret)))
            {
                Check(response.StatusCode==HttpStatusCode.OK&&response.Headers.CacheControl?.NoStore==true,"guarded device token denied");
                using var json=System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                var token=json.RootElement.GetProperty("accessToken").GetString()!;
                Check(jwt.ValidateToken(token)?.HasClaim("token_use","device")==true,"incorrect device token kind");
                Check(await Validate(token)==HttpStatusCode.Unauthorized,"device token accepted as account");
            }
            var deniedCode=await Ticket(independent.AccessToken);
            // Remove actual PostgreSQL capability, not a mock availability flag.
            await Exec("REVOKE EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                await Expect(HttpMethod.Post,"/api/auth/audit/register",HttpStatusCode.ServiceUnavailable,Signup("http-blocked"));
                await Expect(HttpMethod.Post,"/api/auth/login",HttpStatusCode.ServiceUnavailable,new{login="http-owner",password});
                await Expect(HttpMethod.Post,"/api/auth/refresh",HttpStatusCode.ServiceUnavailable,new{refreshToken=independent.RefreshToken});
                await Expect(HttpMethod.Post,mobilePath+"/enroll",HttpStatusCode.ServiceUnavailable,Enrollment(deniedCode));
                await Expect(HttpMethod.Post,"/api/identities/token",HttpStatusCode.ServiceUnavailable,DeviceCredentials(managedSecret));
            }
            finally{await Exec("GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid) TO mystic_recovery_mutator");}
            await using(var scope=app.Services.CreateAsyncScope())
            {
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                Check(!await db.Users.AnyAsync(x=>x.Login=="http-blocked"),"denied signup committed");
                Check(await db.RefreshTokens.CountAsync()==2,"denied login or refresh changed sessions");
                Check(await db.AccountMobileAgents.CountAsync()==1&&await db.AccountMobileAgents.AnyAsync(x=>x.Id==mobileId&&x.RevokedUtc!=null),
                    "denied mobile enrollment changed credentials");
                Check(await db.Set<AuthRecoveryMutationReceipt>().CountAsync(x=>x.Kind=="authenticate-managed-identity")==1,"device authentication receipt missing or admission mutated state");
                Check(await db.Set<AuthRecoveryMutationReceipt>().CountAsync(x=>x.Kind=="enroll-mobile-agent")==1&&
                    await db.Set<AuthRecoveryMutationReceipt>().CountAsync(x=>x.Kind=="revoke-mobile-agent")==1,"mobile HTTP receipts missing");
            }
            await Expect(HttpMethod.Post,mobilePath+"/enroll",HttpStatusCode.Unauthorized,Enrollment(deniedCode));
            var unconfirmedCode=await Ticket(independent.AccessToken);
            // Commit succeeded but independent confirmation fails: no credentials may escape.
            await Exec("REVOKE EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM mystic_recovery_mutator");
            try
            {
                using var failed=await Call(HttpMethod.Post,"/api/auth/login",new{login="http-owner",password});
                Check(failed.StatusCode==HttpStatusCode.ServiceUnavailable,"unconfirmed issuance reported success");
                var body=await failed.Content.ReadAsStringAsync();
                Check(!body.Contains("accessToken",StringComparison.OrdinalIgnoreCase)&&!body.Contains("refreshToken",StringComparison.OrdinalIgnoreCase),"unconfirmed credentials leaked");
                using var failedDevice=await Call(HttpMethod.Post,"/api/identities/token",DeviceCredentials(managedSecret));
                Check(failedDevice.StatusCode==HttpStatusCode.ServiceUnavailable&&
                    !(await failedDevice.Content.ReadAsStringAsync()).Contains("accessToken",StringComparison.OrdinalIgnoreCase),
                    "unconfirmed device token leaked");
                using var failedMobile=await Call(HttpMethod.Post,mobilePath+"/enroll",Enrollment(unconfirmedCode));
                Check(failedMobile.StatusCode==HttpStatusCode.ServiceUnavailable,"unconfirmed mobile enrollment reported success");
                var mobileBody=await failedMobile.Content.ReadAsStringAsync();
                Check(!mobileBody.Contains("\"secret\"",StringComparison.OrdinalIgnoreCase),"unconfirmed mobile secret leaked");
            }
            finally{await Exec("GRANT EXECUTE ON FUNCTION recovery_authority.complete_mutation(text,uuid) TO mystic_recovery_mutator");}
            await Expect(HttpMethod.Post,"/api/auth/logout",HttpStatusCode.OK,new{refreshToken=independent.RefreshToken});
            Check(await Validate(independent.AccessToken)==HttpStatusCode.Unauthorized,"logout session remained active");
            Check(await Validate(other.AccessToken)==HttpStatusCode.NoContent,"logout affected foreign account");
            await app.StopAsync();
            Console.WriteLine("Guarded mobile HTTPS routes passed: single-use tickets, foreign/repeated revoke, retired credential denial, authority denial and no unconfirmed secret.");
            Console.WriteLine("Guarded Auth HTTPS smoke passed: real JWT/controllers, signup, replay, ownership, no-store, denied admission and unconfirmed issuance.");
        }
        finally
        {
            await mutator.DisposeAsync();
            directory.Delete(true);
        }
    }
}
