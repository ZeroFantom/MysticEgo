using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Models.Autorization.Data;
using Models.Autorization.Configuration;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

static async Task RunMessenger()
{
    await MessengerIdentitySmoke.Run();
    await MessengerIngressSmoke.Run();
    await MessengerWebhookHttpSmoke.Run();
    await MessengerPollingSmoke.Run();
    await MessengerOutboundSmoke.Run();
    await MessengerWorldHandoffSmoke.Run();
    await ChatRpSmoke.Run();
    await ChatRpRuntimeSmoke.Run();
    await ChatRpConsentSmoke.Run();
    await ChatRpManagementSmoke.Run();
    await ChatRpCustomSmoke.Run();
    await ChatRpVkCallbackSmoke.Run();
    await TelegramMiniSmoke.Run();
}

if(args.Length!=0)
{
    if(args.Length==2&&args[0] is ("--local-fence-probe" or "--local-fence-hold" or "--local-fence-startup"))
    {await AuthLocalWriterFenceSmoke.Probe(args[0],args[1]);return;}
    if(args.Length!=1)throw new ArgumentException("Unknown AuthSmoke mode");
    if(args[0]=="--restored-process-death-child"){await AuthRestoredProcessDeathSmoke.Child();return;}
    if(args[0]=="--messenger-http"){await MessengerWebhookHttpSmoke.Run();return;}
    if(args[0]=="--messenger"){await RunMessenger();return;}
    if(args[0]=="--local-fence"){await AuthLocalWriterFenceSmoke.Run();return;}
    if(args[0]=="--migration-postgres"){await AuthMigrationRehearsalSmoke.Run();return;}
    if(args[0]=="--authority-postgres"){await AuthRecoveryAuthoritySmoke.Run();return;}
    if(args[0]!="--recovery-postgres")throw new ArgumentException("Unknown AuthSmoke mode");
    await RecoveryPostgresSmoke.Run();
    return;
}

await AuthLocalWriterFenceSmoke.Run();
await AuthMigrationPreflightSmoke.Run();
await AuthPrivateSnapshotSmoke.Run();
await AuthBackupEnvelopeSmoke.Run();
await RefreshReplaySmoke.Run();
JwtKeyRingSmoke.Run();
SignedPublicTrustSmoke.Run();
await WorkloadTrustSmoke.Run();
await TotpSmoke.Run();
AuthKeyRingSmoke.Run();
await MfaHttpSmoke.Run();
await DarkIdentityRootSmoke.Run();
await PasskeySmoke.Run();
await PersonAccountBindingSmoke.Run();

// Minimal runnable signing/verification regression smoke test; independent of Auth HTTP server.
var dir=Path.Combine(Path.GetTempPath(),"mysticego-test-"+Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(dir);
try
{
    using(var rsa=RSA.Create(3072))
    {
        File.WriteAllText(Path.Combine(dir,"private.pem"),rsa.ExportPkcs8PrivateKeyPem());
        File.WriteAllText(Path.Combine(dir,"public.pem"),rsa.ExportSubjectPublicKeyInfoPem());
    }
    var options=new JwtOptions{Issuer="test-issuer",Audience="test-audience",PrivateKeyPath=Path.Combine(dir,"private.pem"),PublicKeyPath=Path.Combine(dir,"public.pem")};
    var svc=new JwtTokenService(options);
    var uid=Guid.NewGuid();
    var sid=Guid.NewGuid();
    var (jwt,expires)=svc.GenerateAccessToken(new User{Id=uid,Login="test"},["system.developer"],["node.command"],sid);
    var verified=svc.ValidateToken(jwt);
    if(verified?.Identity?.IsAuthenticated!=true || !verified.HasClaim("permission","node.command"))throw new Exception("JWT RSA access token validation failed");
    if(verified?.FindFirst("mystic_session")?.Value!=sid.ToString("D"))throw new Exception("Missing stable session claim");
    if(expires<=DateTime.UtcNow)throw new Exception("JWT has an invalid expiry");
    var verifyOnly=new JwtTokenService(new JwtOptions{Issuer=options.Issuer,Audience=options.Audience,PublicKeyPath=options.PublicKeyPath});
    if(verifyOnly.ValidateToken(jwt)?.FindFirst("mystic_session")?.Value!=sid.ToString("D"))
        throw new Exception("Separate verifier requires private key");
    var wrongAudience=new JwtTokenService(new JwtOptions{Issuer=options.Issuer,Audience="different-service",PublicKeyPath=options.PublicKeyPath});
    var wrongIssuer=new JwtTokenService(new JwtOptions{Issuer="different-realm",Audience=options.Audience,PublicKeyPath=options.PublicKeyPath});
    if(wrongAudience.ValidateToken(jwt)!=null||wrongIssuer.ValidateToken(jwt)!=null)
        throw new Exception("JWT issuer/audience isolation failed");
    var deviceSecret=Convert.ToHexString(RandomNumberGenerator.GetBytes(40));
    var hash=BCrypt.Net.BCrypt.HashPassword(deviceSecret);
    if(!BCrypt.Net.BCrypt.Verify(deviceSecret,hash) || BCrypt.Net.BCrypt.Verify("invalid",hash))throw new Exception("Device secret hashing failed");
    Console.WriteLine("AuthSmoke passed (RSA JWT, scoped permission claims and BCrypt device secrets)");
}
finally {try{Directory.Delete(dir,true);}catch{}}


// Account presentation patches must be limited to safe display values.
static bool ValidPresentation(string json)
{
    using var doc = System.Text.Json.JsonDocument.Parse(json);
    return Api.Auth.Controllers.AccountPresentationStore.Valid(doc.RootElement);
}
if (!ValidPresentation("""{"language":"ko","font":"editorial","theme":"dark","primary":"#aabbcc","intensity":50}""") ||
    ValidPresentation("""{"language":"xx"}""") ||
    ValidPresentation("""{"font":"url(https://example.invalid)"}""") ||
    ValidPresentation("""{"primary":"red;display:none"}""") ||
    ValidPresentation("""{"allow":true}""") ||
    ValidPresentation("""{"language":"en","language":"ru"}"""))
    throw new Exception("Account presentation validation failed");
Console.WriteLine("Account presentation validation passed");


if (!Api.Auth.AccountConsentPolicy.Valid([]) || !Api.Auth.AccountConsentPolicy.Valid(["avatar-desktop"]) ||
    Api.Auth.AccountConsentPolicy.Valid(null) || Api.Auth.AccountConsentPolicy.Valid(["unknown"]) ||
    Api.Auth.AccountConsentPolicy.Valid(["avatar-desktop","avatar-desktop"]))
    throw new Exception("Feature permission policy validation failed");

var dbOptions=new DbContextOptionsBuilder<AuthDbContext>().UseSqlite("Data Source=:memory:").Options;
await using(var db=new AuthDbContext(dbOptions))
{
    await db.Database.OpenConnectionAsync();
    await db.Database.EnsureCreatedAsync();
    await AccountSecuritySchema.UpgradeAsync(db,default);
    await AccountSecuritySchema.UpgradeAsync(db,default);
    var owner=new User{Login="owner",PasswordHash="test"};
    var other=new User{Login="other",PasswordHash="test"};
    db.Users.AddRange(owner,other);
    var current=Guid.NewGuid();var remote=Guid.NewGuid();var unrelated=Guid.NewGuid();
    db.RefreshTokens.AddRange(
        new RefreshToken{UserId=owner.Id,SessionId=current,Token="current",ExpiresAt=DateTime.UtcNow.AddDays(1)},
        new RefreshToken{UserId=owner.Id,SessionId=remote,Token="remote",ExpiresAt=DateTime.UtcNow.AddDays(1)},
        new RefreshToken{UserId=other.Id,SessionId=unrelated,Token="other",ExpiresAt=DateTime.UtcNow.AddDays(1)});
    await db.SaveChangesAsync();
    var count=await db.RefreshTokens.Where(x=>x.UserId==owner.Id&&(x.SessionId==null||x.SessionId!=current)).ExecuteDeleteAsync();
    if(count!=1||!await db.RefreshTokens.AnyAsync(x=>x.SessionId==current)||!await db.RefreshTokens.AnyAsync(x=>x.SessionId==unrelated))
        throw new Exception("Revoking other sessions did not preserve current/unrelated sessions");
    // Internal candidate registry: verify possession, replay, expiry, account/session/realm isolation.
    var identity=new Models.Autorization.Services.DarkIdentityRegistry(db);
    var identityNow=DateTime.UtcNow;
    var secondIdentitySession=Guid.NewGuid();
    db.RefreshTokens.Add(new RefreshToken{UserId=owner.Id,SessionId=secondIdentitySession,Token="identity-test-session",ExpiresAt=identityNow.AddDays(1)});
    await db.SaveChangesAsync();
    using var identityPrivate=ECDsa.Create(ECCurve.NamedCurves.nistP256);
    using var wrongPrivate=ECDsa.Create(ECCurve.NamedCurves.nistP256);
    var publicIdentity=Convert.ToBase64String(identityPrivate.ExportSubjectPublicKeyInfo());
    var ticket=await identity.Begin(owner.Id,current,"test-auth","mobile",publicIdentity,identityNow,default)??throw new Exception("Candidate challenge");
    string SignCandidate(ECDsa key,Models.Autorization.Services.DarkIdentityRegistry.Ticket challenge)=>Convert.ToBase64String(key.SignData(Convert.FromBase64String(challenge.PayloadBase64),HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
    var proof=SignCandidate(identityPrivate,ticket);
    if(await identity.Complete(other.Id,unrelated,ticket.Id,"test-auth",proof,identityNow,default)!=null||
       await identity.Complete(owner.Id,secondIdentitySession,ticket.Id,"test-auth",proof,identityNow,default)!=null||
       await identity.Complete(owner.Id,current,ticket.Id,"other-auth",proof,identityNow,default)!=null||
       await identity.Complete(owner.Id,current,ticket.Id,"test-auth",SignCandidate(wrongPrivate,ticket),identityNow,default)!=null||
       await identity.Complete(owner.Id,current,ticket.Id,"test-auth",proof,identityNow.AddMinutes(3),default)!=null)
        throw new Exception("Candidate binding or signature validation");
    var candidate=await identity.Complete(owner.Id,current,ticket.Id,"test-auth",proof,identityNow,default)??throw new Exception("Candidate proof rejected");
    var presence=await identity.BeginPresence(owner.Id,current,candidate.Id,"test-auth",identityNow,default)??throw new Exception("Presence challenge");
    var presenceSignature=SignCandidate(identityPrivate,presence);
    if(await identity.BeginPresence(owner.Id,current,candidate.Id,"other-auth",identityNow,default)!=null||
       await identity.BeginPresence(other.Id,unrelated,candidate.Id,"test-auth",identityNow,default)!=null||
       await identity.Complete(owner.Id,current,presence.Id,"test-auth",presenceSignature,identityNow,default)!=null||
       await identity.CompletePresence(owner.Id,current,ticket.Id,"test-auth",proof,identityNow,default)!=null||
       await identity.CompletePresence(owner.Id,secondIdentitySession,presence.Id,"test-auth",presenceSignature,identityNow,default)!=null||
       await identity.CompletePresence(owner.Id,current,presence.Id,"test-auth",proof,identityNow,default)!=null||
       await identity.CompletePresence(owner.Id,current,presence.Id,"test-auth",presenceSignature,identityNow.AddMinutes(3),default)!=null)
        throw new Exception("Presence separation or binding failed");
    if(await identity.CompletePresence(owner.Id,current,presence.Id,"test-auth",presenceSignature,identityNow,default)==null||
       await identity.CompletePresence(owner.Id,current,presence.Id,"test-auth",presenceSignature,identityNow,default)!=null)
        throw new Exception("Presence replay or valid proof failed");
    var deliveryAgent=new AccountMobileAgent{Id=Guid.NewGuid(),UserId=owner.Id,Name="Identity test",Os="Android",CreatedUtc=identityNow,LastSeenUtc=identityNow,SecretHash=new string('a',64)};
    var foreignDeliveryAgent=new AccountMobileAgent{Id=Guid.NewGuid(),UserId=other.Id,Name="Other test",Os="Android",CreatedUtc=identityNow,LastSeenUtc=identityNow,SecretHash=new string('b',64)};
    var otherOwnedAgent=new AccountMobileAgent{Id=Guid.NewGuid(),UserId=owner.Id,Name="Second device",Os="Android",CreatedUtc=identityNow,LastSeenUtc=identityNow,SecretHash=new string('c',64)};
    db.AccountMobileAgents.AddRange(deliveryAgent,foreignDeliveryAgent,otherOwnedAgent);await db.SaveChangesAsync();
    if(await identity.BeginPresence(owner.Id,current,candidate.Id,"test-auth",identityNow,default,foreignDeliveryAgent.Id)!=null)throw new Exception("Cross-owner delivery target");
    var delivery=await identity.BeginPresence(owner.Id,current,candidate.Id,"test-auth",identityNow,default,deliveryAgent.Id)??throw new Exception("Delivery challenge");
    var deliverySig=SignCandidate(identityPrivate,delivery);
    if((await identity.PendingDelivery(owner.Id,deliveryAgent.Id,"test-auth",identityNow,default)).Single().Id!=delivery.Id||
       (await identity.PendingDelivery(other.Id,foreignDeliveryAgent.Id,"test-auth",identityNow,default)).Length!=0||
       (await identity.PendingDelivery(owner.Id,otherOwnedAgent.Id,"test-auth",identityNow,default)).Length!=0||
       await identity.CompleteDelivery(owner.Id,otherOwnedAgent.Id,delivery.Id,"test-auth",deliverySig,identityNow,default)!=null||
       await identity.CompleteDelivery(owner.Id,deliveryAgent.Id,delivery.Id,"test-auth",deliverySig,identityNow.AddMinutes(3),default)!=null||
       await identity.CompletePresence(owner.Id,current,delivery.Id,"test-auth",deliverySig,identityNow,default)!=null||
       await identity.CompleteDelivery(owner.Id,foreignDeliveryAgent.Id,delivery.Id,"test-auth",deliverySig,identityNow,default)!=null||
       await identity.DeliveryState(owner.Id,secondIdentitySession,delivery.Id,"test-auth",identityNow,default)!=null)throw new Exception("Delivery isolation");
    if(await identity.CompleteDelivery(owner.Id,deliveryAgent.Id,delivery.Id,"test-auth",deliverySig,identityNow,default)==null||
       await identity.CompleteDelivery(owner.Id,deliveryAgent.Id,delivery.Id,"test-auth",deliverySig,identityNow,default)!=null||
       await identity.DeliveryState(owner.Id,current,delivery.Id,"test-auth",identityNow,default)!="verified")throw new Exception("Delivery receipt or replay");
    var revokedDelivery=await identity.BeginPresence(owner.Id,current,candidate.Id,"test-auth",identityNow,default,deliveryAgent.Id)??throw new Exception("Second delivery");
    await db.AccountMobileAgents.Where(x=>x.Id==deliveryAgent.Id).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,identityNow),default);
    if(await identity.CompleteDelivery(owner.Id,deliveryAgent.Id,revokedDelivery.Id,"test-auth",SignCandidate(identityPrivate,revokedDelivery),identityNow,default)!=null)throw new Exception("Revoked device delivered proof");
    db.AccountMobileAgents.RemoveRange(deliveryAgent,foreignDeliveryAgent,otherOwnedAgent);await db.SaveChangesAsync();
    var beforeRevoke=await identity.BeginPresence(owner.Id,current,candidate.Id,"test-auth",identityNow,default)??throw new Exception("Presence before revoke");
    if(await identity.Complete(owner.Id,current,ticket.Id,"test-auth",proof,identityNow,default)!=null||
       (await identity.List(other.Id,default)).Count!=0||
       await identity.Revoke(other.Id,unrelated,candidate.Id,identityNow,default)||
       !await identity.Revoke(owner.Id,current,candidate.Id,identityNow,default)||
       await identity.Revoke(owner.Id,current,candidate.Id,identityNow,default)||
       await identity.Begin(owner.Id,current,"test-auth","darkring",publicIdentity,identityNow,default)!=null||
       (await identity.List(owner.Id,default)).Single().RevokedUtc is null)
        throw new Exception("Candidate replay, isolation or revoke");
    if(await identity.CompletePresence(owner.Id,current,beforeRevoke.Id,"test-auth",SignCandidate(identityPrivate,beforeRevoke),identityNow,default)!=null||await identity.BeginPresence(owner.Id,current,candidate.Id,"test-auth",identityNow,default)!=null)throw new Exception("Revoked candidate confirmed presence");
    using var nonP256=ECDsa.Create(ECCurve.NamedCurves.nistP384);
    if(DarkIdentityProof.CanonicalKey(Convert.ToBase64String(nonP256.ExportSubjectPublicKeyInfo()),out _)||
       DarkIdentityProof.CanonicalKey(publicIdentity+"\n",out _))
        throw new Exception("Invalid candidate key accepted");
    if(await identity.Begin(other.Id,unrelated,"test-auth","mobile",publicIdentity,identityNow,default)!=null)
        throw new Exception("Candidate public key reused across accounts");
    var pilot=new Microsoft.Extensions.Configuration.ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
        ["DarkIdentity:CandidateEnrollmentEnabled"]="true",["DarkIdentity:Realm"]="isolated-test",
        ["DarkIdentity:ManagementOrigin"]="https://test.example.invalid",["DarkIdentity:PilotAccounts:0"]=owner.Id.ToString()
    }).Build();
    if(!Api.Auth.Controllers.DarkIdentityController.PilotAllowed(pilot,owner.Id)||
        Api.Auth.Controllers.DarkIdentityController.PilotAllowed(pilot,other.Id)||
        Api.Auth.Controllers.DarkIdentityController.ValidOrigin("http://test.example.invalid")||
        Api.Auth.Controllers.DarkIdentityController.ValidOrigin("https://test.example.invalid/path"))
        throw new Exception("DarkIdentity pilot configuration boundary");
    pilot["DarkIdentity:CandidateEnrollmentEnabled"]="false";
    if(Api.Auth.Controllers.DarkIdentityController.PilotAllowed(pilot,owner.Id))throw new Exception("DarkIdentity pilot default disabled");
    Console.WriteLine("DarkIdentity candidate proof, durable registry and revocation smoke passed");
    // Recovery review has no public route or capability: test only the internal persisted ledger.
    var recoveryOperator=new User{Login="recovery-operator",PasswordHash="test"};
    var recoveryRole=new Role{Code="system.developer",DisplayName="Test developer"};
    db.Users.Add(recoveryOperator);db.Roles.Add(recoveryRole);await db.SaveChangesAsync();
    db.UserRoles.Add(new UserRole{UserId=recoveryOperator.Id,RoleId=recoveryRole.Id});
    var recoverySession=Guid.NewGuid();
    db.RefreshTokens.Add(new RefreshToken{UserId=recoveryOperator.Id,SessionId=recoverySession,Token="recovery-test-session",ExpiresAt=identityNow.AddDays(3)});
    await db.SaveChangesAsync();
    var recoveryReviewers=new HashSet<Guid>{recoveryOperator.Id,other.Id,owner.Id};
    var recovery=new Models.Autorization.Services.DarkIdentityRecoveryReviewLedger(db,recoveryReviewers);
    using var replacementKey=ECDsa.Create(ECCurve.NamedCurves.nistP256);
    var replacementPublic=Convert.ToBase64String(replacementKey.ExportSubjectPublicKeyInfo());
    var recoveryCase=Guid.NewGuid();
    var keysBefore=await db.DarkIdentityKeys.CountAsync();
    var sessionsBefore=await db.RefreshTokens.CountAsync();
    if(await recovery.Open(other.Id,unrelated,owner.Id,recoveryCase,"test-auth",replacementPublic,true,identityNow,default)!=null||
       await recovery.Open(owner.Id,current,owner.Id,recoveryCase,"test-auth",replacementPublic,true,identityNow,default)!=null||
       await recovery.Open(recoveryOperator.Id,recoverySession,owner.Id,recoveryCase,"test-auth",replacementPublic,false,identityNow,default)!=null||
       await recovery.Open(recoveryOperator.Id,recoverySession,owner.Id,recoveryCase,"test-auth",publicIdentity,true,identityNow,default)!=null)
        throw new Exception("Recovery intake boundary failed");
    var reviewId=await recovery.Open(recoveryOperator.Id,recoverySession,owner.Id,recoveryCase,"test-auth",replacementPublic,true,identityNow,default)??throw new Exception("Recovery case not stored");
    if(await recovery.Open(recoveryOperator.Id,recoverySession,owner.Id,Guid.NewGuid(),"test-auth",replacementPublic,true,identityNow,default)!=null||
       await recovery.Decide(recoveryOperator.Id,recoverySession,other.Id,reviewId,"test-auth",replacementPublic,true,identityNow,default)||
       await recovery.Decide(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"other-auth",replacementPublic,true,identityNow,default)||
       await recovery.Decide(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",Convert.ToBase64String(wrongPrivate.ExportSubjectPublicKeyInfo()),true,identityNow,default)||
       await recovery.Decide(other.Id,unrelated,owner.Id,reviewId,"test-auth",replacementPublic,true,identityNow,default)||
       await recovery.Read(other.Id,unrelated,owner.Id,reviewId,"test-auth",identityNow,default)!=null)
        throw new Exception("Recovery review binding failed");
    // A fresh ledger instance reads the database record; no process-local authorization state.
    var recoveredLedger=new Models.Autorization.Services.DarkIdentityRecoveryReviewLedger(db,new HashSet<Guid>{recoveryOperator.Id});
    if(!await recoveredLedger.Decide(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",replacementPublic,true,identityNow.AddMinutes(1),default)||
       await recoveredLedger.Decide(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",replacementPublic,false,identityNow.AddMinutes(2),default)||
       (await recoveredLedger.Read(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",identityNow.AddMinutes(2),default))?.State!="identity-reviewed")
        throw new Exception("Recovery review decision or replay failed");
    var recoveryProof=await recoveredLedger.BeginProof(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",replacementPublic,identityNow.AddMinutes(2),default)??throw new Exception("Recovery proof challenge missing");
    var recoveryPayload=Convert.FromBase64String(recoveryProof.PayloadBase64);
    var recoverySignature=Convert.ToBase64String(replacementKey.SignData(recoveryPayload,HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
    var wrongRecoverySignature=Convert.ToBase64String(wrongPrivate.SignData(recoveryPayload,HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence));
    if(!System.Text.Encoding.UTF8.GetString(recoveryPayload).StartsWith("mysticego.darkidentity.recovery-proof.v1\n",StringComparison.Ordinal)||
       await recoveredLedger.BeginProof(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",replacementPublic,identityNow.AddMinutes(2),default)!=null||
       await recoveredLedger.CompleteProof(recoveryOperator.Id,recoverySession,other.Id,reviewId,"test-auth",replacementPublic,recoverySignature,identityNow.AddMinutes(2),default)||
       await recoveredLedger.CompleteProof(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"other-auth",replacementPublic,recoverySignature,identityNow.AddMinutes(2),default)||
       await recoveredLedger.CompleteProof(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",replacementPublic,wrongRecoverySignature,identityNow.AddMinutes(2),default)||
       await recoveredLedger.CompleteProof(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",replacementPublic,recoverySignature,identityNow.AddMinutes(4),default))
        throw new Exception("Recovery proof binding or expiry failed");
    if(!await recoveredLedger.CompleteProof(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",replacementPublic,recoverySignature,identityNow.AddMinutes(3),default)||
       await recoveredLedger.CompleteProof(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",replacementPublic,recoverySignature,identityNow.AddMinutes(3),default)||
       await db.DarkIdentityRecoveryProofs.CountAsync(x=>x.ReviewId==reviewId&&x.ConsumedUtc!=null)!=1)
        throw new Exception("Recovery proof verification or replay failed");
    if(await recovery.Open(recoveryOperator.Id,recoverySession,owner.Id,recoveryCase,"test-auth",replacementPublic,true,identityNow.AddMinutes(2),default)!=null)
        throw new Exception("External case replay");
    var expiredReview=await recovery.Open(recoveryOperator.Id,recoverySession,owner.Id,Guid.NewGuid(),"test-auth",replacementPublic,true,identityNow.AddMinutes(2),default)??throw new Exception("Recovery expiry fixture");
    if(await recovery.Decide(recoveryOperator.Id,recoverySession,owner.Id,expiredReview,"test-auth",replacementPublic,true,identityNow.AddHours(25),default)||
       (await recovery.Read(recoveryOperator.Id,recoverySession,owner.Id,expiredReview,"test-auth",identityNow.AddHours(25),default))?.State!="expired")
        throw new Exception("Recovery review expiration failed");
    await db.UserRoles.Where(x=>x.UserId==recoveryOperator.Id).ExecuteDeleteAsync();
    if(await recovery.Read(recoveryOperator.Id,recoverySession,owner.Id,reviewId,"test-auth",identityNow.AddMinutes(3),default)!=null||
       await recovery.Decide(recoveryOperator.Id,recoverySession,owner.Id,expiredReview,"test-auth",replacementPublic,true,identityNow.AddMinutes(3),default)||
       await db.DarkIdentityKeys.CountAsync()!=keysBefore||await db.RefreshTokens.CountAsync()!=sessionsBefore||
       await db.Users.Where(x=>x.Id==owner.Id).Select(x=>x.PasswordHash).SingleAsync()!="test")
        throw new Exception("Recovery role revocation or authority boundary failed");
    // Remove synthetic operator and case fixtures, not any user's real data.
    await db.DarkIdentityRecoveryReviews.Where(x=>x.UserId==owner.Id).ExecuteDeleteAsync();
    await db.Users.Where(x=>x.Id==recoveryOperator.Id).ExecuteDeleteAsync();
    await db.Roles.Where(x=>x.Id==recoveryRole.Id).ExecuteDeleteAsync();
    Console.WriteLine("DarkIdentity recovery review metadata and no-authority boundary smoke passed");
    var enrolled=new AccountMobileAgent{Id=Guid.NewGuid(),UserId=owner.Id,Name="Test Android",Os="Android 15",SecretHash=new string('A',64),CreatedUtc=DateTime.UtcNow};
    db.AccountMobileAgents.Add(enrolled);await db.SaveChangesAsync();
    if(await db.AccountMobileAgents.CountAsync(x=>x.UserId==other.Id)!=0)throw new Exception("Mobile Agent account isolation");
    var now=DateTime.UtcNow;
    await db.AccountMobileAgents.Where(x=>x.Id==enrolled.Id).ExecuteUpdateAsync(x=>x.SetProperty(a=>a.LastSeenUtc,now));
    var history=new Models.Autorization.Services.MobileAgentHistory(db);
    var job=await history.Request(owner.Id,current,enrolled.Id,"battery-status",now,default)??throw new Exception("Mobile history admission");
    if(await history.Request(owner.Id,current,enrolled.Id,"shell",now,default)!=null||
        (await history.Pending(other.Id,enrolled.Id,now,default)).Count!=0||
        await history.Decide(owner.Id,Guid.NewGuid(),job.Id,true,now,default)!=null||
        await history.Complete(owner.Id,enrolled.Id,job.Id,true,"50",now,default)!=null)throw new Exception("Mobile history isolation");
    if((await history.Decide(owner.Id,enrolled.Id,job.Id,true,now,default))?.State!="accepted"||
        await history.Decide(owner.Id,enrolled.Id,job.Id,true,now,default)!=null||
        await history.Complete(owner.Id,enrolled.Id,job.Id,true,"999",now,default)!=null||
        (await history.Complete(owner.Id,enrolled.Id,job.Id,true,"52",now,default))?.State!="reported-success"||
        await history.Complete(owner.Id,enrolled.Id,job.Id,true,"52",now,default)!=null)throw new Exception("Mobile transition replay");
    db.ChangeTracker.Clear();
    var persisted=await new Models.Autorization.Services.MobileAgentHistory(db).Read(owner.Id,null,now.AddMinutes(3),default);
    if(persisted.Single().Result!="52"||(await history.Read(other.Id,null,now,default)).Count!=0)throw new Exception("Mobile durable history");
    var job2=await history.Request(owner.Id,current,enrolled.Id,"vibrate",now,default)??throw new Exception("Mobile second job");
    await history.Revoke(owner.Id,enrolled.Id,now,default);
    if(await history.Decide(owner.Id,enrolled.Id,job2.Id,true,now,default)!=null||
        (await history.Read(owner.Id,null,now,default)).Single(x=>x.Id==job2.Id).State!="revoked")throw new Exception("Mobile revoke ledger");
    await history.Cleanup(owner.Id,now.AddDays(31),default);
    if((await history.Read(owner.Id,null,now.AddDays(31),default)).Count!=0)throw new Exception("Mobile history retention");
    var grant=new AccountDeviceGrant{UserId=owner.Id,DeviceId=Guid.NewGuid(),GrantId=Guid.NewGuid(),Scope="avatar-desktop",PolicyVersion="1",GrantedUtc=DateTime.UtcNow};
    db.AccountDeviceGrants.Add(grant);await db.SaveChangesAsync();
    var revoked=await db.AccountDeviceGrants.Where(x=>x.UserId==other.Id&&x.DeviceId==grant.DeviceId).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,DateTime.UtcNow));
    if(revoked!=0)throw new Exception("Cross-account device revocation");
}
Console.WriteLine("Account security schema, scope validation and session isolation passed");


// Verify the shared credential policy, Unicode lengths and stored hash format.
var policy=new PasswordPolicy();
if(!CredentialPolicy.ValidLogin("zero.fantom")||CredentialPolicy.ValidLogin("a")||
   CredentialPolicy.ValidLogin("a bcd")||CredentialPolicy.ValidLogin("abcd\n")||
   CredentialPolicy.ValidLogin("-abcd")||CredentialPolicy.ValidLogin(new string('a',41)))
    throw new Exception("Login policy regression");
if(CredentialPolicy.PasswordError("correct horse battery staple","owner",policy)!=null||
   CredentialPolicy.PasswordError("123456789012345","owner",policy)==null||
   CredentialPolicy.PasswordError("too short","owner",policy)==null||
   CredentialPolicy.PasswordError("long password\nwith newline","owner",policy)==null||
   CredentialPolicy.PasswordError(new string('界',129),"owner",policy)==null)
    throw new Exception("Password policy regression");
var hasher=new VersionedPasswordHasher();
var password=string.Concat(Enumerable.Repeat("한글密碼",25))+" A";
var first=hasher.Hash(password);var second=hasher.Hash(password);
if(first==second||first.Length>200||!hasher.Verify(password,first)||!hasher.Verify(password,second)||
   hasher.Verify(password+"x",first)||hasher.Verify(password,first.Replace("$600000$","$999999999$"))||
   hasher.Verify(password,"pbkdf2-sha256$v1$600000$invalid$invalid"))
    throw new Exception("Versioned hash regression");
var prefix=new string('x',72);
if(hasher.Verify(prefix+"different",hasher.Hash(prefix+"original")))
    throw new Exception("Password suffix after 72 bytes was ignored");
var legacy=BCrypt.Net.BCrypt.HashPassword("legacy test password");
if(!hasher.Verify("legacy test password",legacy)||hasher.Verify("wrong",legacy))
    throw new Exception("Legacy BCrypt compatibility regression");
Console.WriteLine("Credential policy, Unicode and versioned hashing smoke checks passed");

var grants=new Models.Autorization.Services.DesktopPairing();
var instant=DateTimeOffset.UtcNow;
var verifier=new string('b',64);
var challenge=Models.Autorization.Services.DesktopPairing.Hash(verifier);
var account=Guid.NewGuid();
var code=grants.Create(account,"source-proof",challenge,instant)??throw new Exception("Pairing grant missing");
if(grants.Consume(code,new string('c',64),instant)!=null)throw new Exception("Wrong verifier accepted");
var accepted=grants.Consume(code,verifier,instant);
if(accepted?.UserId!=account||accepted?.SourceHash!="source-proof")throw new Exception("Pairing grant not bound to source");
if(grants.Consume(code,verifier,instant)!=null)throw new Exception("Pairing replay accepted");
code=grants.Create(account,"source-proof",challenge,instant)!;
if(grants.Consume(code,verifier,instant.AddSeconds(61))!=null)throw new Exception("Expired pairing accepted");
if(grants.Create(account,"source-proof","bad",instant)!=null)throw new Exception("Invalid challenge accepted");
Console.WriteLine("Desktop pairing proof, expiry and replay tests passed");

var qrStore=new Models.Autorization.Services.QrSignIn();
var qrPairing=new Models.Autorization.Services.DesktopPairing();
var qrVerifier=new string('a',64);var qrOther=new string('b',64);
var qrNow=DateTimeOffset.UtcNow;var qrAccount=Guid.NewGuid();
var qrView=qrStore.Start(Models.Autorization.Services.DesktopPairing.Hash(qrVerifier),"Android 15 Mobile MysticEgoAndroid/1",qrNow)??throw new Exception("QR start failed");
if(qrView.Device.Client!="MysticEgo Mobile"||qrView.Device.Os!="Android")throw new Exception("Mobile device not classified");
if(qrStore.Redeem(qrView.Id,qrOther,qrNow).State!="invalid"||qrStore.Redeem(qrView.Id,qrVerifier,qrNow).State!="pending")throw new Exception("QR proof not enforced");
if(qrStore.Approve(qrView.Id,"wrong",qrAccount,"source",qrPairing,qrNow))throw new Exception("QR comparison bypassed");
if(!qrStore.Approve(qrView.Id,qrView.Comparison,qrAccount,"source",qrPairing,qrNow)||qrStore.Approve(qrView.Id,qrView.Comparison,qrAccount,"source",qrPairing,qrNow))throw new Exception("QR approval replay");
var qrGrant=qrStore.Redeem(qrView.Id,qrVerifier,qrNow).Grant??throw new Exception("QR grant missing");
if(qrPairing.Consume(qrGrant,qrVerifier,qrNow)?.UserId!=qrAccount||qrStore.Redeem(qrView.Id,qrVerifier,qrNow).Grant!=null)throw new Exception("QR replay accepted");
var qrExpired=qrStore.Start(Models.Autorization.Services.DesktopPairing.Hash(qrVerifier),null,qrNow)!;
if(qrStore.Inspect(qrExpired.Id,qrNow.AddMinutes(3))!=null)throw new Exception("Expired QR visible");
var qrCancelled=qrStore.Start(Models.Autorization.Services.DesktopPairing.Hash(qrVerifier),null,qrNow)!;
qrStore.Cancel(qrCancelled.Id,qrOther,qrNow);
if(qrStore.Inspect(qrCancelled.Id,qrNow)==null)throw new Exception("Foreign verifier cancelled QR");
qrStore.Cancel(qrCancelled.Id,qrVerifier,qrNow);
if(qrStore.Inspect(qrCancelled.Id,qrNow)!=null)throw new Exception("QR cancellation failed");
if(Models.Autorization.Services.SessionDevice.Describe("Mozilla iPhone OS 18_0 Safari").Os!="iOS"||Models.Autorization.Services.SessionDevice.Describe(null).Kind!="unknown")throw new Exception("Device classification mismatch");
Console.WriteLine("QR challenge, comparison, approval, expiry, cancellation, replay and mobile classification passed");

var mobileModel=Models.Autorization.Services.SessionDevice.Describe("Android 15 Mobile MysticEgoAndroid/1 MysticModel/Google_Pixel_8");
if(mobileModel.Model!="Google Pixel 8"||mobileModel.Client!="MysticEgo Mobile")throw new Exception("Mobile model metadata missing");
if(Models.Autorization.Services.SessionDevice.Describe("Android 15 Mobile MysticModel/Fake").Model!=null)throw new Exception("Unmarked model accepted");

var qrLimited=qrStore.Start(Models.Autorization.Services.DesktopPairing.Hash(qrVerifier),null,qrNow)!;
for(var i=0;i<5;i++)if(qrStore.Approve(qrLimited.Id,"invalid",qrAccount,"source",qrPairing,qrNow))throw new Exception("Invalid comparison approved");
if(qrStore.Inspect(qrLimited.Id,qrNow)!=null||qrStore.Approve(qrLimited.Id,qrLimited.Comparison,qrAccount,"source",qrPairing,qrNow))throw new Exception("QR attempt limit bypassed");

var deviceQueue=new Models.Autorization.Services.DeviceActionQueue();
var deviceOwner=Guid.NewGuid();var deviceSource=Guid.NewGuid();var deviceTarget=Guid.NewGuid();var deviceNow=DateTimeOffset.UtcNow;
deviceQueue.Presence(deviceOwner,deviceTarget,true,deviceNow);
var deviceRequest=deviceQueue.Request(deviceOwner,deviceSource,deviceTarget,"open-assistant",deviceNow)??throw new Exception("Device request failed");
if(deviceQueue.Request(deviceOwner,deviceSource,deviceTarget,"shell",deviceNow)!=null||deviceQueue.List(Guid.NewGuid(),deviceTarget,deviceNow).Length!=0||deviceQueue.Decide(deviceOwner,deviceSource,deviceRequest.Id,true,deviceNow)!=null)throw new Exception("Device isolation failure");
if(deviceQueue.Decide(deviceOwner,deviceTarget,deviceRequest.Id,true,deviceNow)?.State!="approved"||deviceQueue.Decide(deviceOwner,deviceTarget,deviceRequest.Id,true,deviceNow)!=null)throw new Exception("Device replay failure");
if(deviceQueue.List(deviceOwner,deviceTarget,deviceNow.AddMinutes(3)).Length!=0)throw new Exception("Device request expiry failure");
Console.WriteLine("Device request allowlist, account isolation, target approval and replay checks passed");

var leaseQueue=new Models.Autorization.Services.DeviceActionQueue();
if(!leaseQueue.Presence(deviceOwner,deviceTarget,true,deviceNow)||!leaseQueue.Ready(deviceOwner,deviceNow).Contains(deviceTarget)||leaseQueue.Ready(Guid.NewGuid(),deviceNow).Count!=0||leaseQueue.Ready(deviceOwner,deviceNow.AddSeconds(36)).Count!=0)throw new Exception("Receiving lease isolation or expiry failure");
leaseQueue.Presence(deviceOwner,deviceTarget,true,deviceNow);leaseQueue.Presence(deviceOwner,deviceTarget,false,deviceNow);if(leaseQueue.Ready(deviceOwner,deviceNow).Count!=0)throw new Exception("Receive disable failed");
leaseQueue.Presence(deviceOwner,deviceTarget,true,deviceNow);
var cancelRequest=leaseQueue.Request(deviceOwner,deviceSource,deviceTarget,"open-profile",deviceNow)!;
if(leaseQueue.Cancel(deviceOwner,deviceTarget,cancelRequest.Id,deviceNow)!=null||leaseQueue.Cancel(deviceOwner,deviceSource,cancelRequest.Id,deviceNow)?.State!="cancelled"||leaseQueue.Decide(deviceOwner,deviceTarget,cancelRequest.Id,true,deviceNow)!=null)throw new Exception("Request cancellation isolation failure");
Console.WriteLine("Receiving lease expiry and source cancellation passed");

var nativeQueue=new Models.Autorization.Services.MobileAgentRequests();
var nativeOwner=Guid.NewGuid();var nativeSession=Guid.NewGuid();var nativeTarget=Guid.NewGuid();var nativeNow=DateTimeOffset.UtcNow;
var nativeTicket=nativeQueue.Issue(nativeOwner,nativeSession,nativeNow)!;
if(nativeQueue.Consume(nativeTicket,nativeNow)?.Owner!=nativeOwner||nativeQueue.Consume(nativeTicket,nativeNow)!=null)throw new Exception("Native pairing ticket replay");
var expiredTicket=nativeQueue.Issue(nativeOwner,nativeSession,nativeNow)!;
if(nativeQueue.Consume(expiredTicket,nativeNow.AddMinutes(3))!=null)throw new Exception("Native pairing expiry");
var nativeSecret=Models.Autorization.Services.MobileAgentRequests.Secret();
if(!Models.Autorization.Services.MobileAgentRequests.Match(Models.Autorization.Services.MobileAgentRequests.Hash(nativeSecret),nativeSecret)||Models.Autorization.Services.MobileAgentRequests.Match(Models.Autorization.Services.MobileAgentRequests.Hash(nativeSecret),new string('b',64)))throw new Exception("Native secret comparison");
Console.WriteLine("Mobile Agent pairing ticket and secret validation passed");

var avatarQueue=new Models.Autorization.Services.DeviceActionQueue();
var avatarState=new Models.Autorization.Services.DeviceActionQueue.AvatarSnapshot("wave","happy",1.25);
if(avatarQueue.Handoff(deviceOwner,deviceSource,deviceTarget,avatarState,deviceNow)!=null)throw new Exception("Avatar handoff without readiness");
avatarQueue.Presence(deviceOwner,deviceTarget,true,deviceNow);
if(avatarQueue.Handoff(deviceOwner,deviceSource,deviceTarget,avatarState with{PhaseSeconds=double.NaN},deviceNow)!=null||
    avatarQueue.Handoff(deviceOwner,deviceSource,deviceTarget,avatarState with{Motion="shell"},deviceNow)!=null)throw new Exception("Invalid avatar state accepted");
var avatarOffer=avatarQueue.Handoff(deviceOwner,deviceSource,deviceTarget,avatarState,deviceNow)??throw new Exception("Avatar handoff missing");
if(avatarQueue.List(Guid.NewGuid(),deviceTarget,deviceNow).Length!=0||avatarQueue.Decide(deviceOwner,deviceSource,avatarOffer.Id,true,deviceNow)!=null)throw new Exception("Avatar isolation");
if(avatarQueue.Decide(deviceOwner,deviceTarget,avatarOffer.Id,true,deviceNow)?.Avatar!=avatarState||avatarQueue.Decide(deviceOwner,deviceTarget,avatarOffer.Id,true,deviceNow)!=null)throw new Exception("Avatar one-shot decision");
if(avatarQueue.ReportAvatarFrame(Guid.NewGuid(),deviceTarget,avatarOffer.Id,deviceNow)!=null||
   avatarQueue.ReportAvatarFrame(deviceOwner,deviceSource,avatarOffer.Id,deviceNow)!=null)
    throw new Exception("Avatar frame receipt isolation");
var avatarReceipt=avatarQueue.ReportAvatarFrame(deviceOwner,deviceTarget,avatarOffer.Id,deviceNow);
if(avatarReceipt?.RenderReportedAt!=deviceNow||
   avatarQueue.ReportAvatarFrame(deviceOwner,deviceTarget,avatarOffer.Id,deviceNow.AddSeconds(1))?.RenderReportedAt!=deviceNow||
   avatarQueue.List(deviceOwner,deviceSource,deviceNow.AddSeconds(1)).Single(x=>x.Id==avatarOffer.Id).RenderReportedAt!=deviceNow)
    throw new Exception("Avatar frame receipt lifecycle");
if(deviceQueue.ReportAvatarFrame(deviceOwner,deviceTarget,deviceRequest.Id,deviceNow)!=null)
    throw new Exception("Non-avatar frame receipt");
var avatarStale=avatarQueue.Handoff(deviceOwner,deviceSource,deviceTarget,avatarState,deviceNow.AddSeconds(1))??throw new Exception("Avatar readiness fixture missing");
if(avatarQueue.ReportAvatarFrame(deviceOwner,deviceTarget,avatarStale.Id,deviceNow.AddSeconds(1))!=null)
    throw new Exception("Unapproved avatar frame receipt");
avatarQueue.Presence(deviceOwner,deviceTarget,false,deviceNow.AddSeconds(1));
if(avatarQueue.Decide(deviceOwner,deviceTarget,avatarStale.Id,true,deviceNow.AddSeconds(1))!=null)throw new Exception("Avatar readiness revoked");
if(avatarQueue.ReportAvatarFrame(deviceOwner,deviceTarget,avatarOffer.Id,deviceNow.AddMinutes(3))!=null)throw new Exception("Expired avatar frame accepted");

var capabilityQueue=new Models.Autorization.Services.DeviceActionQueue();
if(capabilityQueue.Request(deviceOwner,deviceSource,deviceTarget,"signal-device",deviceNow)!=null)throw new Exception("Offline request accepted");
if(capabilityQueue.Presence(deviceOwner,deviceTarget,true,deviceNow,["shell"]))throw new Exception("Unknown capability registered");
capabilityQueue.Presence(deviceOwner,deviceTarget,true,deviceNow,["signal-device","open-app-settings"]);
if(capabilityQueue.Request(deviceOwner,deviceSource,deviceTarget,"show-device-info",deviceNow)!=null)throw new Exception("Unadvertised capability accepted");
var nativeRequest=capabilityQueue.Request(deviceOwner,deviceSource,deviceTarget,"open-app-settings",deviceNow)!;
capabilityQueue.Presence(deviceOwner,deviceTarget,true,deviceNow,["signal-device"]);
if(capabilityQueue.Decide(deviceOwner,deviceTarget,nativeRequest.Id,true,deviceNow)!=null||capabilityQueue.List(deviceOwner,deviceSource,deviceNow).Single(i=>i.Id==nativeRequest.Id).State!="cancelled")throw new Exception("Removed capability request survived");
var signalRequest=capabilityQueue.Request(deviceOwner,deviceSource,deviceTarget,"signal-device",deviceNow)!;
if(capabilityQueue.Decide(deviceOwner,deviceTarget,signalRequest.Id,true,deviceNow.AddSeconds(36))!=null)throw new Exception("Expired receiving lease approved");
capabilityQueue.Presence(deviceOwner,deviceTarget,true,deviceNow.AddSeconds(37),["signal-device"]);
if(capabilityQueue.Decide(deviceOwner,deviceTarget,signalRequest.Id,true,deviceNow.AddSeconds(37))!=null)throw new Exception("Expired request resurrected");
Console.WriteLine("Device capability, atomic receiving lease and cancellation tests passed");

await ExternalIdentitySmoke.Run();

await ExternalLinkSmoke.Run();

await ProviderProofSmoke.Run();

await ExternalOAuthSmoke.Run();
await CreatorOAuthSmoke.Run();
var phoneIndexKey=new string('a',64);
var phoneSubject=Api.Auth.Controllers.PhoneVerification.Subject("+46701234567",phoneIndexKey);
if(!Api.Auth.Controllers.PhoneVerification.NumberValid("+46701234567")||
   new[]{"46701234567","+01234567","+12345","+1234567890123456","+46701234567\n","*100#","tel:+46701234567"}.Any(Api.Auth.Controllers.PhoneVerification.NumberValid)||
   phoneSubject.Length!=64||phoneSubject.Contains("46701234567")||
   phoneSubject==Api.Auth.Controllers.PhoneVerification.Subject("+46701234568",phoneIndexKey)||
   phoneSubject==Api.Auth.Controllers.PhoneVerification.Subject("+46701234567",new string('b',64))||
   !new Models.Autorization.Services.ExternalIdentityKey("phone","verified-phone:v1",phoneSubject).Valid||
   new Models.Autorization.Services.ExternalIdentityKey("phone","verified-phone:v1","+46701234567").Valid||
   new Models.Autorization.Services.ExternalIdentityKey("phone","other",phoneSubject).Valid)
    throw new Exception("Phone proof format and keyed index regression");
using(var phoneDisabled=new Api.Auth.Controllers.PhoneVerification(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build(),TimeProvider.System))
{
    if(phoneDisabled.Enabled||await phoneDisabled.Start(Guid.NewGuid(),Guid.NewGuid(),"+46701234567",default) is not null||
       await phoneDisabled.Confirm(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),"123456",default) is not null)
        throw new Exception("Phone verification enabled without provider configuration");
}


await OAuthCallbackSmoke.Run();

await ExternalAccountApiSmoke.Run();

await ExternalRevocationSmoke.Run();

await ExternalLoginSmoke.Run();

ExternalLoginHttpSmoke.Run();

await RunMessenger();
