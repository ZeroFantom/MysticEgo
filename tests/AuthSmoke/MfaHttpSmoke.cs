using System.Globalization;
using System.Security.Cryptography;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Extensions;
using Models.Autorization.Security;
using Models.Autorization.Services;

internal static class MfaHttpSmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("mfa-http-fixture-");
        try
        {
            var owner=new User{Login="mfa-http-owner"};
            var passOwner=new User{Login="passkey-http-owner"};
            var manageOwner=new User{Login="passkey-http-management"};
            var passSid=Guid.NewGuid();
            using var passKey=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var passId=RandomNumberGenerator.GetBytes(32);
            const string passOrigin="https://localhost:7443";
            var limited=new User{Login="mfa-http-limited"};
            var excluded=new User{Login="mfa-http-excluded"};
            const string password="fixture-only-password",realm="mfa-http-fixture";
            var seed=Encoding.ASCII.GetBytes("12345678901234567890");
            var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="Development"});
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Configuration.AddInMemoryCollection(new Dictionary<string,string?>{
                ["Authorization:KycStatusPilot:Enabled"]="true",
                ["Authorization:KycStatusPilot:Accounts:0"]=owner.Id.ToString(),
                ["Authorization:KycStatusPilot:Accounts:1"]=manageOwner.Id.ToString(),
                ["Authorization:PasskeyPilot:Enabled"]="true",
                ["Authorization:PasskeyPilot:Realm"]=realm,
                ["Authorization:PasskeyPilot:Origin"]=passOrigin,
                ["Authorization:PasskeyPilot:Accounts:0"]=passOwner.Id.ToString(),
                ["Authorization:PasskeyPilot:Accounts:1"]=manageOwner.Id.ToString(),
                ["Authorization:MfaPilot:Enabled"]="true",
                ["Authorization:DataProtection:Enabled"]="true",
                ["Authorization:MfaPilot:Realm"]=realm,
                ["Authorization:MfaPilot:Accounts:0"]=owner.Id.ToString(),
                ["Authorization:MfaPilot:Accounts:1"]=limited.Id.ToString()});
            var opt=new AuthorizationOptions{ConnectionString="Data Source="+Path.Combine(dir.FullName,"auth.db"),
                Jwt=new JwtOptions{SecretKey=new string('h',64)}};
            builder.Services.AddAuthorizationFramework(opt);
            // Auth framework discovery requires MVC metadata even in this minimal host.
            builder.Services.AddControllers();
            builder.Services.AddScoped<AuthService>();
            // Disposable fixture only; encrypted disk ring is tested separately in AuthKeyRingSmoke.
            builder.Services.AddSingleton<IDataProtectionProvider>(new EphemeralDataProtectionProvider());
            builder.Services.AddRateLimiter(o=>o.AddFixedWindowLimiter("auth-sensitive",x=>{
                x.PermitLimit=100;x.Window=TimeSpan.FromMinutes(1);x.QueueLimit=0;}));
            await using var app=builder.Build();
            app.UseRouting();
            app.UseRateLimiter();
            app.UseAuthentication();
            app.UseAuthorization();
            Api.Auth.MfaStatusApi.Map(app);
            if(!Api.Auth.KycStatusPilotApi.Map(app))throw new Exception("KYC status pilot was not mapped");
            if(!Api.Auth.MfaPilotApi.Map(app))throw new Exception("MFA pilot was not mapped");
            if(!Api.Auth.PasskeyPilotApi.Map(app))throw new Exception("Passkey pilot not mapped");
            string excludedChallenge,manageToken;
            await using(var scope=app.Services.CreateAsyncScope())
            {
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                await db.Database.EnsureCreatedAsync();
                await AccountSecuritySchema.UpgradeAsync(db,default);
                var hasher=scope.ServiceProvider.GetRequiredService<IPasswordHasher>();
                var ledger=new TotpFactorLedger(db,scope.ServiceProvider.GetRequiredService<IDataProtectionProvider>(),realm);
                foreach(var user in new[]{owner,limited,excluded})
                {
                    user.PasswordHash=hasher.Hash(password);
                    db.Users.Add(user);
                    var id=Guid.NewGuid();
                    db.Set<AccountTotpFactor>().Add(new AccountTotpFactor{UserId=user.Id,FactorId=id,Enabled=true,
                        ProtectedSeed=ledger.ProtectSeed(user.Id,id,seed)});
                }
                await db.SaveChangesAsync();
                passOwner.PasswordHash=hasher.Hash(password);
                manageOwner.PasswordHash=hasher.Hash(password);
                db.Users.AddRange(passOwner,manageOwner);
                db.RefreshTokens.Add(new RefreshToken{UserId=passOwner.Id,SessionId=passSid,Token=Guid.NewGuid().ToString("N"),
                    ExpiresAt=DateTime.UtcNow.AddDays(1)});
                await db.SaveChangesAsync();
                if(await new KycLifecycleLedger(db).StartAsync(manageOwner.Id,0,DateTime.UtcNow,default)==null)
                    throw new Exception("KYC status fixture missing");
                var setupTime=DateTimeOffset.UtcNow.AddMinutes(-6);
                var passLedger=new PasskeyLedger(db,hasher,realm,passOrigin);
                var registration=await passLedger.BeginAsync(passOwner.Id,passSid,password,true,setupTime,default)
                    ??throw new Exception("Passkey HTTP registration fixture missing");
                if(!await passLedger.CompleteAsync(passOwner.Id,passSid,registration.Id,password,true,
                    PasskeyCryptoSmoke.Registration(registration,passKey,passId,passOrigin,"localhost"),setupTime,default))
                    throw new Exception("Passkey HTTP registration fixture failed");
                excludedChallenge=await scope.ServiceProvider.GetRequiredService<AuthService>()
                    .BeginMfaLoginAsync(excluded.Login,password,realm,DateTimeOffset.UtcNow,default)
                    ??throw new Exception("Excluded account fixture challenge missing");
                manageToken=(await scope.ServiceProvider.GetRequiredService<AuthService>().LoginAsync(manageOwner.Login,password,null,null,default))?.AccessToken
                    ??throw new Exception("Passkey management fixture session missing");
            }
            await app.StartAsync();
            using var client=new HttpClient{BaseAddress=new Uri(app.Urls.Single())};
            Task<HttpResponseMessage> Begin(string login,string pwd)=>client.PostAsJsonAsync("/api/auth/mfa/login/begin",new{login,password=pwd});
            Task<HttpResponseMessage> Complete(string challenge,string code)=>client.PostAsJsonAsync("/api/auth/mfa/login/complete",new{challenge,code});
            void Require(bool ok,string message){if(!ok)throw new Exception(message);}
            string Code()=>Totp.Compute(seed,DateTimeOffset.UtcNow.ToUnixTimeSeconds()/30).ToString("D6",CultureInfo.InvariantCulture);
            using(var rejected=await Begin(excluded.Login,password))Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Excluded account began MFA");
            using(var rejected=await Complete(excludedChallenge,Code()))Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Excluded account completed MFA");
            for(var i=0;i<5;i++)
                using(var rejected=await Begin(limited.Login,"wrong"))Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Wrong password accepted");
            using(var rejected=await Begin(limited.Login,password))Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Password attempt budget bypassed");
            using(var request=new HttpRequestMessage(HttpMethod.Post,"/api/auth/mfa/login/begin"))
            {
                request.Content=JsonContent.Create(new{login=owner.Login,password});
                request.Headers.Add("Origin","https://foreign.invalid");
                using var rejected=await client.SendAsync(request);
                Require(rejected.StatusCode==HttpStatusCode.NotFound,"Browser request accepted by local pilot");
            }
            using var begin=await Begin(owner.Login,password);
            Require(begin.IsSuccessStatusCode&&begin.Headers.CacheControl?.NoStore==true,"MFA begin response invalid");
            using var json=JsonDocument.Parse(await begin.Content.ReadAsStringAsync());
            var challenge=json.RootElement.GetProperty("challenge").GetString()!;
            Require(challenge.Length==64&&!json.RootElement.TryGetProperty("accessToken",out _)&&!json.RootElement.TryGetProperty("refreshToken",out _),"Early session issued");
            using(var rejected=await Complete(challenge,"invalid"))Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Invalid TOTP accepted");
            using var complete=await Complete(challenge,Code());
            Require(complete.IsSuccessStatusCode&&complete.Headers.CacheControl?.NoStore==true,"MFA complete response invalid");
            using var session=JsonDocument.Parse(await complete.Content.ReadAsStringAsync());
            Require(!string.IsNullOrEmpty(session.RootElement.GetProperty("accessToken").GetString())&&
                !string.IsNullOrEmpty(session.RootElement.GetProperty("refreshToken").GetString()),"MFA tokens missing");
            using(var replay=await Complete(challenge,Code()))Require(replay.StatusCode==HttpStatusCode.Unauthorized,"MFA challenge replay accepted");
            using(var unauthenticated=await client.GetAsync("/api/auth/mfa/status"))
                Require(unauthenticated.StatusCode==HttpStatusCode.Unauthorized,"Anonymous MFA status accepted");
            using(var statusRequest=new HttpRequestMessage(HttpMethod.Get,"/api/auth/mfa/status"))
            {
                statusRequest.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",session.RootElement.GetProperty("accessToken").GetString());
                using var status=await client.SendAsync(statusRequest);
                Require(status.IsSuccessStatusCode&&status.Headers.CacheControl?.NoStore==true,"Authenticated MFA status unavailable");
                using var state=JsonDocument.Parse(await status.Content.ReadAsStringAsync());
                Require(state.RootElement.GetProperty("state").GetString()=="active"&&
                    state.RootElement.GetProperty("enrollmentAvailable").GetBoolean()==false&&
                    state.RootElement.EnumerateObject().Count()==2,"MFA status exposed unexpected state");
            }
            using(var anonymous=await client.GetAsync("/api/auth/kyc/status"))
                Require(anonymous.StatusCode==HttpStatusCode.Unauthorized,"Anonymous KYC status accepted");
            async Task<HttpResponseMessage> KycStatus(string token,string path="/api/auth/kyc/status",bool forwarded=false)
            {
                using var req=new HttpRequestMessage(HttpMethod.Get,path);
                req.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",token);
                if(forwarded)req.Headers.Add("X-Forwarded-Host","foreign.invalid");
                return await client.SendAsync(req);
            }
            foreach(var pair in new[]{(Token:session.RootElement.GetProperty("accessToken").GetString()!,State:"not-started"),
                (Token:manageToken,State:"pending")})
            {
                using var response=await KycStatus(pair.Token);
                Require(response.IsSuccessStatusCode&&response.Headers.CacheControl?.NoStore==true,"KYC status unavailable");
                using var state=JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                Require(state.RootElement.GetProperty("state").GetString()==pair.State&&
                    !state.RootElement.GetProperty("verificationAvailable").GetBoolean()&&
                    state.RootElement.EnumerateObject().Count()==2,"KYC status leaked data or crossed accounts");
            }
            using(var rejected=await KycStatus(manageToken,"/api/auth/kyc/status?userId="+owner.Id))
                Require(rejected.StatusCode==HttpStatusCode.BadRequest,"KYC status accepted user selector");
            using(var rejected=await KycStatus(manageToken,forwarded:true))
                Require(rejected.StatusCode==HttpStatusCode.NotFound,"Forwarded KYC status accepted");
            using(var rejected=await client.PostAsJsonAsync("/api/auth/passkey/login/begin",new{login=excluded.Login}))
                Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Excluded account began passkey HTTP login");
            using(var request=new HttpRequestMessage(HttpMethod.Post,"/api/auth/passkey/login/begin"))
            {
                request.Content=JsonContent.Create(new{login=passOwner.Login});
                request.Headers.Add("Origin",passOrigin);
                using var rejected=await client.SendAsync(request);
                Require(rejected.StatusCode==HttpStatusCode.NotFound,"Direct browser request reached Auth passkey pilot");
            }
            using var passBegin=await client.PostAsJsonAsync("/api/auth/passkey/login/begin",new{login=passOwner.Login});
            Require(passBegin.IsSuccessStatusCode&&passBegin.Headers.CacheControl?.NoStore==true,"Passkey HTTP begin invalid");
            using var passJson=JsonDocument.Parse(await passBegin.Content.ReadAsStringAsync());
            var passRoot=passJson.RootElement;
            Require(!passRoot.TryGetProperty("accessToken",out _)&&!passRoot.TryGetProperty("refreshToken",out _),"Early passkey session");
            var ticket=new PasskeyLedger.Ticket(passRoot.GetProperty("challenge").GetGuid(),
                passRoot.GetProperty("options").GetRawText(),DateTime.UtcNow.AddMinutes(2));
            using var assertion=JsonDocument.Parse(PasskeyCryptoSmoke.Assertion(ticket,passKey,passId,passOwner.Id,passOrigin,"localhost",1));
            var body=new{challenge=ticket.Id,assertion=assertion.RootElement,code=(string?)null};
            using var passComplete=await client.PostAsJsonAsync("/api/auth/passkey/login/complete",body);
            Require(passComplete.IsSuccessStatusCode&&passComplete.Headers.CacheControl?.NoStore==true,"Passkey HTTP completion failed");
            using var passSession=JsonDocument.Parse(await passComplete.Content.ReadAsStringAsync());
            Require(passSession.RootElement.GetProperty("user").GetProperty("login").GetString()==passOwner.Login&&
                !string.IsNullOrEmpty(passSession.RootElement.GetProperty("refreshToken").GetString()),"Passkey HTTP wrong account or missing session");
            using(var replay=await client.PostAsJsonAsync("/api/auth/passkey/login/complete",body))
                Require(replay.StatusCode==HttpStatusCode.Unauthorized,"Passkey HTTP replay accepted");
            using(var anonymous=await client.GetAsync("/api/auth/passkey/manage/list"))
                Require(anonymous.StatusCode==HttpStatusCode.Unauthorized,"Anonymous passkey list accepted");
            using(var own=new HttpRequestMessage(HttpMethod.Get,"/api/auth/passkey/manage/list"))
            {
                own.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",
                    passSession.RootElement.GetProperty("accessToken").GetString());
                using var listed=await client.SendAsync(own);
                Require(listed.IsSuccessStatusCode&&listed.Headers.CacheControl?.NoStore==true,"Own passkey list unavailable");
                using var rows=JsonDocument.Parse(await listed.Content.ReadAsStringAsync());
                Require(rows.RootElement.GetArrayLength()==1&&rows.RootElement[0].EnumerateObject().Count()==3&&
                    rows.RootElement[0].TryGetProperty("credentialHash",out _),"Passkey list exposed unexpected data");
            }
            using(var excludedList=new HttpRequestMessage(HttpMethod.Get,"/api/auth/passkey/manage/list"))
            {
                excludedList.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",
                    session.RootElement.GetProperty("accessToken").GetString());
                using var denied=await client.SendAsync(excludedList);
                Require(denied.StatusCode==HttpStatusCode.Unauthorized,"Excluded account reached passkey management");
            }
            Console.WriteLine("Passkey HTTP smoke passed (local gate, synthetic WebAuthn, allowlist and replay)");
            async Task<HttpResponseMessage> Manage(string action,string? token,object? payload=null)
            {
                using var request=new HttpRequestMessage(payload is null?HttpMethod.Get:HttpMethod.Post,"/api/auth/passkey/manage/"+action);
                if(token is not null)request.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",token);
                if(payload is not null)request.Content=JsonContent.Create(payload);
                return await client.SendAsync(request);
            }
            using(var rejected=await Manage("list",null))
                Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Anonymous passkey list accepted");
            using(var rejected=await Manage("list",session.RootElement.GetProperty("accessToken").GetString()))
                Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Excluded account accessed management");
            using(var empty=await Manage("list",manageToken))
            {
                using var rows=JsonDocument.Parse(await empty.Content.ReadAsStringAsync());
                Require(empty.IsSuccessStatusCode&&rows.RootElement.GetArrayLength()==0,"Foreign credential leaked into list");
            }
            using(var denied=await Manage("begin",manageToken,new{password="wrong"}))
                Require(denied.StatusCode==HttpStatusCode.Unauthorized,"Wrong password began registration");
            using var register=await Manage("begin",manageToken,new{password});
            Require(register.IsSuccessStatusCode&&register.Headers.CacheControl?.NoStore==true,"Passkey management begin failed");
            using var registerJson=JsonDocument.Parse(await register.Content.ReadAsStringAsync());
            var registerRoot=registerJson.RootElement;
            var regTicket=new PasskeyLedger.Ticket(registerRoot.GetProperty("challenge").GetGuid(),
                registerRoot.GetProperty("options").GetRawText(),DateTime.UtcNow.AddMinutes(2));
            using var newKey=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var newId=RandomNumberGenerator.GetBytes(32);
            using var attestation=JsonDocument.Parse(PasskeyCryptoSmoke.Registration(regTicket,newKey,newId,passOrigin,"localhost"));
            var registerBody=new{challenge=regTicket.Id,password,attestation=attestation.RootElement};
            using(var denied=await Manage("complete",passSession.RootElement.GetProperty("accessToken").GetString(),registerBody))
                Require(denied.StatusCode==HttpStatusCode.Unauthorized,"Foreign session completed registration");
            using(var registered=await Manage("complete",manageToken,registerBody))
                Require(registered.StatusCode==HttpStatusCode.NoContent,"Passkey management registration failed");
            using(var replay=await Manage("complete",manageToken,registerBody))
                Require(replay.StatusCode==HttpStatusCode.Unauthorized,"Passkey management replay accepted");
            var hash=Convert.ToHexString(SHA256.HashData(newId)).ToLowerInvariant();
            using(var own=await Manage("list",manageToken))
            {
                using var rows=JsonDocument.Parse(await own.Content.ReadAsStringAsync());
                Require(own.IsSuccessStatusCode&&rows.RootElement.GetArrayLength()==1&&
                    rows.RootElement[0].GetProperty("credentialHash").GetString()==hash&&
                    rows.RootElement[0].EnumerateObject().Count()==3,"Passkey summary contained unexpected fields");
            }
            using(var revoked=await Manage("revoke",manageToken,new{credentialHash=hash,password}))
                Require(revoked.StatusCode==HttpStatusCode.NoContent,"Passkey management revoke failed");
            using(var rejected=await Manage("list",manageToken))
                Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Revoked session still accessed passkey management");
            using(var rejected=await KycStatus(manageToken))
                Require(rejected.StatusCode==HttpStatusCode.Unauthorized,"Revoked session accessed KYC status");
            Console.WriteLine("Passkey management HTTP smoke passed (own list, registration, replay, revocation and live session)");
            await app.StopAsync();
            Console.WriteLine("MFA HTTP smoke passed (local gate, account allowlist, password budget, no early tokens, completion and replay)");
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();try{dir.Delete(true);}catch{}}
    }
}
