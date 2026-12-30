using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using MysticEgo.Distributed;
using MysticEgo.Soul;
using MysticEgo.Api.Orchestra.Controllers;
using Models.Data;
using MysticEgo.Api.Orchestra;
using MysticEgo.WorldAI;
using Microsoft.Data.Sqlite;

if(args.Length!=0)
{
    if(args.Length!=1||args[0]!="--identity-runtime")throw new ArgumentException("Unknown CollectiveHttpSmoke mode");
    await IdentityRuntimeSmoke.Run();
    return;
}

await IdentityRuntimeSmoke.Run();
await LiveAccountSessionSmoke.Run();
await IdentityExchangeSmoke.Run();
await ParentAuthorizationSmoke.Run();
await ExecutionAuthorityHttpSmoke.Run();
await DistributedRevocationSmoke.Run();
await ScopedPeerConnectionSmoke.Run();
await UiAccountBindingSmoke.Run();
await BrowserMfaPilotSmoke.Run();
NodeJwtTrustSmoke.Run();
ScopedPeerAdmissionSmoke.Run();
await ScopedPeerTlsTopologySmoke.Run();
await IdentityOperationsClientSmoke.Run();
await IdentityOperationsControllerSmoke.Run();
FundingLedgerSmoke.Run();
CreatorFundingSmoke.Run();
await YooPaymentSmoke.Run();
await PaymentOrderSmoke.Run();
await AuditCloudSmoke.Run();
await TBankGatewaySmoke.Run();
await PaymentOrderPersistenceSmoke.Run();
PaymentSecretCipherSmoke.Run();
await PaymentVaultStorageSmoke.Run();
await MerchantAssignmentSmoke.Run();
CreatorOverlaySmoke.Run();
await CreatorFundingPersistenceSmoke.Run();
await FundingPersistenceSmoke.Run();
ParallelDimensionsSmoke.Run();
await DimensionMediaCleanupSmoke.Run();
NearbySmoke.Run();
DimensionModelSmoke.Run();
await DimensionPersistenceSmoke.Run();
SpiritualConnectionSmoke.Run();
WorldPresenceSmoke.Run();
SpiritualCommunicationSmoke.Run();
SpiritualJournalSmoke.Run();
await MessengerWorldBridgeSmoke.Run();
await SoulMirrorSmoke.Run();
await WorldPresenceFeedSmoke.Run();
await WorldAuthoritySmoke.Run();
await WorldSimulationSmoke.Run();
await WorldSimulationHostSmoke.Run();
NpcRoutineSmoke.Run();
NpcInitiativeSmoke.Run();
NpcRelationshipSmoke.Run();
NpcVisitQuestSmoke.Run();
await NpcQuestRewardSmoke.Run();
NpcQuestChainSmoke.Run();
await CollectiveVisitQuestSmoke.Run();
await DynamicWorldEventSmoke.Run();
WorldChronicleSmoke.Run();
WorldEraSmoke.Run();
await PlayerWorldJourneySmoke.Run();
await PlayerWorldQuestActionSmoke.Run();
SpiritualDialogueSmoke.Run();
SpiritualNpcMemorySmoke.Run();

var tmp=Directory.CreateTempSubdirectory("collective-http-").FullName;
void Check(bool ok,string message){if(!ok)throw new Exception(message);}
var callRegistry=new AuditCallRegistry(TimeProvider.System);
var caller=Guid.NewGuid();var callee=Guid.NewGuid();var stranger=Guid.NewGuid();
var invitation=callRegistry.Start(caller,callee,"video")!;
Check(callRegistry.Active(callee)?.Incoming==true&&callRegistry.Active(callee)?.Peer==caller,"caller identity");
Check(callRegistry.Active(stranger) is null&&!callRegistry.Accept(invitation.Id,stranger),"stranger call access");
Check(callRegistry.Start(callee,stranger,"audio") is null,"busy recipient");
Check(!callRegistry.Signal(invitation.Id,caller,"offer","v=0\r\nfixture"),"signal before consent");
Check(!callRegistry.Accept(invitation.Id,caller)&&callRegistry.Accept(invitation.Id,callee),"callee consent");
Check(callRegistry.Signal(invitation.Id,caller,"offer","v=0\r\nfixture")&&!callRegistry.Signal(invitation.Id,caller,"offer","v=0\r\nfixture"),"one offer");
Check(callRegistry.Active(callee)?.RemoteSdp=="v=0\r\nfixture","offer to intended recipient");
Check(callRegistry.Signal(invitation.Id,callee,"answer","v=0\r\nanswer")&&callRegistry.Active(caller)?.RemoteSdp=="v=0\r\nanswer","answer to caller");
var turnNow=DateTimeOffset.UtcNow;
var accepted=callRegistry.Active(caller)!;
var direct=new ConfigurationBuilder().Build();
Check(AuditTurn.Create(direct,accepted,caller,turnNow)?.IceTransportPolicy=="all","explicit legacy direct mode");
var turnSecret=new string('x',48);
var relay=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
 ["AuditCalls:Turn:Mode"]="relay",["AuditCalls:Turn:Urls"]="turn:relay.example.invalid:3478?transport=udp,turns:relay.example.invalid:5349?transport=tcp",
 ["AuditCalls:Turn:Secret"]=turnSecret
}).Build();
var ice=AuditTurn.Create(relay,accepted,caller,turnNow)!;
var server=ice.IceServers.Single();
Check(ice.IceTransportPolicy=="relay"&&server.Urls.Length==2&&ice.ExpiresAt==accepted.Expires.AddMinutes(5),"relay transport and deadline");
Check(server.Credential==Convert.ToBase64String(HMACSHA1.HashData(Encoding.UTF8.GetBytes(turnSecret),Encoding.UTF8.GetBytes(server.Username))),"coturn credential HMAC");
Check(!server.Username.Contains(caller.ToString("N"))&&server.Username!=AuditTurn.Create(relay,accepted,callee,turnNow)!.IceServers[0].Username,"opaque per-participant tag");
Check(AuditTurn.Create(relay,accepted with {Phase="ringing"},caller,turnNow) is null,"no ICE before accept");
Check(AuditTurn.Create(relay,accepted,caller,accepted.Expires) is null,"no expired ICE");
foreach(var bad in new[]{"https://example.invalid:443","turn:example.invalid:0","turn:example.invalid:65536","turn:user@host:3478","turns:host:5349?transport=udp","turn:host:3478?foo=bar"})
 Check(!AuditTurn.ValidUrl(bad),"invalid TURN endpoint accepted");
relay["AuditCalls:Turn:Secret"]="";
Check(AuditTurn.Create(relay,accepted,caller,turnNow) is null,"broken relay config must not fall back");
Check(!callRegistry.End(invitation.Id,stranger)&&callRegistry.End(invitation.Id,callee)&&callRegistry.Active(caller) is null,"call termination");
var key=Encoding.UTF8.GetBytes("isolated-collective-test-secret-32-bytes");
var builder=WebApplication.CreateBuilder();
builder.Host.UseDefaultServiceProvider(options => options.ValidateScopes = true);
builder.WebHost.UseUrls("http://127.0.0.1:0");
builder.Configuration["Soul:StoragePath"]=Path.Combine(tmp,"souls");
builder.Services.AddSingleton(new NodeOptions{NodeId="test",DataPath=Path.Combine(tmp,"node.db")});
builder.Services.AddSingleton<NodeState>();builder.Services.AddSocial();builder.Services.AddSingleton<PlayerPrivacyService>();builder.Services.AddSoul();
builder.Services.AddSingleton(new AuditCallRegistry(TimeProvider.System));
builder.Services.AddSingleton(sp=>new StreamDirectory(sp.GetRequiredService<NodeState>(),TimeProvider.System));
builder.Services.AddHttpClient();builder.Services.AddScoped<CollectiveVoice>();builder.Services.AddSingleton<StickerStore>();
builder.Configuration["WorldAI:StoragePath"] = Path.Combine(tmp, "world-ai");
builder.Services.AddSingleton<WorldAiJobQueue>();
builder.Services.AddSingleton<WorldAiCluster>();
builder.Services.AddSingleton<DevelopmentTeam>();
var provider = new QuestFixtureProvider();
builder.Services.AddHttpClient("world-ai").ConfigurePrimaryHttpMessageHandler(() => provider);
builder.Services.AddControllers().AddApplicationPart(typeof(CollectiveController).Assembly)
    .AddApplicationPart(typeof(WorldAiController).Assembly);
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o=>{
    o.TokenValidationParameters=new(){ValidateIssuer=true,ValidIssuer="test",ValidateAudience=true,ValidAudience="test",
        ValidateIssuerSigningKey=true,IssuerSigningKey=new SymmetricSecurityKey(key),ValidateLifetime=true};
});
builder.Services.AddAuthorization(o=>o.AddPolicy("operator",p=>p.RequireAuthenticatedUser().RequireAssertion(c=>!c.User.HasClaim("token_use","device"))));
await using var app=builder.Build();
app.UseAuthentication();app.UseAuthorization();app.MapControllers();
try{
 await app.StartAsync();
 var origin=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
 using var http=new HttpClient{BaseAddress=new Uri(origin)};
 var actor=Guid.NewGuid();var other=Guid.NewGuid();
 string Token(string id, string role = "audit", string kind = "account")=>new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken("test","test",
    [new Claim(ClaimTypes.NameIdentifier,id),new Claim(ClaimTypes.Name,"smoke-user"), new Claim(ClaimTypes.Role,role), new Claim("token_use",kind)],expires:DateTime.UtcNow.AddMinutes(5),
    signingCredentials:new SigningCredentials(new SymmetricSecurityKey(key),SecurityAlgorithms.HmacSha256)));
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(actor.ToString()));
 const string route="/api/v1/collective/";
 async Task<JsonElement> Read(string path){using var r=await http.GetAsync(route+path);var body=await r.Content.ReadAsStringAsync();Check(r.IsSuccessStatusCode,path+" "+r.StatusCode+" "+body);return JsonDocument.Parse(body).RootElement.Clone();}
 var disabledNotice=await Read("calls/notice");
 Check(!disabledNotice.GetProperty("enabled").GetBoolean()&&disabledNotice.GetProperty("call").ValueKind==JsonValueKind.Null,"disabled call notice");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(actor.ToString(),"audit","device"));
 using(var deviceNotice=await http.GetAsync(route+"calls/notice"))Check(deviceNotice.StatusCode==System.Net.HttpStatusCode.Forbidden,"device call notice rejected");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(actor.ToString()));
 Check(EntityMetadata.Describe<StreamAnnouncement>().Id=="mysticego.collective.stream.announcement","stream schema identity");
 // Public announcements are explicit, owner-scoped and use only canonical platform links.
 Check(StreamDirectory.ChannelUrl("twitch","Some_Channel")=="https://www.twitch.tv/some_channel","canonical Twitch link");
 Check(StreamDirectory.ChannelUrl("youtube","UC"+new string('a',22))=="https://www.youtube.com/channel/UC"+new string('a',22)+"/live","canonical YouTube link");
 Check(StreamDirectory.ChannelUrl("twitch","evil.example/path")==null&&StreamDirectory.ChannelUrl("twitch","a\n")==null&&StreamDirectory.ChannelUrl("other","test")==null,"unsafe stream link accepted");
 var listing=new StreamDirectory.Input("twitch","Test_Channel","Testing MysticEgo",true);
 using(var denied=await http.PutAsJsonAsync(route+"streams/mine",listing with {Consent=false}))Check(denied.StatusCode==System.Net.HttpStatusCode.BadRequest,"publication without consent");
 using(var invalid=await http.PutAsJsonAsync(route+"streams/mine",listing with {Channel="https://evil.invalid"}))Check(invalid.StatusCode==System.Net.HttpStatusCode.BadRequest,"arbitrary stream URL");
 using(var published=await http.PutAsJsonAsync(route+"streams/mine",listing))Check(published.IsSuccessStatusCode,"stream publication");
 var cards=await Read("streams");
 Check(cards.GetArrayLength()==1&&cards[0].GetProperty("channel").GetString()=="test_channel"&&!cards[0].TryGetProperty("id",out _),"public stream projection");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(other.ToString()));
 Check(!(await Read("streams/mine")).GetProperty("published").GetBoolean(),"cross-account stream mutation");
 using(var removeOther=await http.PostAsync(route+"streams/mine/unpublish",null))Check(removeOther.IsSuccessStatusCode,"idempotent unpublish");
 Check((await Read("streams")).GetArrayLength()==1,"other account removed stream");
 using(var moderation=await http.PostAsJsonAsync(route+"streams/moderation/"+actor,new{block=true}))Check(moderation.StatusCode==System.Net.HttpStatusCode.Forbidden,"non-owner moderation");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(actor.ToString(),"audit","device"));
 using(var device=await http.GetAsync(route+"streams"))Check(device.StatusCode==System.Net.HttpStatusCode.Forbidden,"device stream directory access");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(actor.ToString()));
 using(var removed=await http.PostAsync(route+"streams/mine/unpublish",null))Check(removed.IsSuccessStatusCode,"own stream removal");
 Check((await Read("streams")).GetArrayLength()==0,"unpublished stream remains visible");
 var me=await Read("me");
 Check(me.GetProperty("profile").GetProperty("id").GetGuid()==actor,"profile identity");
 Check(me.GetProperty("game").GetProperty("level").GetInt32()==1,"real game progress");
 var player=await Read("players/"+actor);
 Check(player.GetProperty("id").GetGuid()==actor&&player.GetProperty("level").GetInt32()==me.GetProperty("game").GetProperty("level").GetInt32()&&!player.TryGetProperty("login",out _)&&!player.TryGetProperty("phone",out _),"minimal real player card");
 var store=app.Services.GetRequiredService<NodeState>().Data;
 var privatePlayer=new SocialProfile{Id=other,AccountId=other,UserId=other.ToString(),GameNickname="Private fixture",Discoverable=false};
 await store.PutAsync(privatePlayer);
 using(var denied=await http.GetAsync(route+"players/"+other))Check(denied.StatusCode==System.Net.HttpStatusCode.NotFound,"private player hidden");
 privatePlayer.Discoverable=true;await store.PutAsync(privatePlayer);
 var locked=await Read("players/"+other);
 Check(!locked.GetProperty("allowed").GetBoolean()&&!locked.TryGetProperty("nickname",out _),"stranger requires explicit consent");
 using(var requested=await http.PostAsync(route+"playerprivacy/request/"+other,null))Check(requested.IsSuccessStatusCode,"access request");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(other.ToString()));
 using(var approved=await http.PostAsJsonAsync(route+"playerprivacy/decision/"+actor,new{action="approve"}))Check(approved.IsSuccessStatusCode,"owner approves");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(actor.ToString()));
 var publicPlayer=await Read("players/"+other);
 Check(publicPlayer.GetProperty("allowed").GetBoolean()&&publicPlayer.GetProperty("rank").ValueKind==JsonValueKind.Null&&publicPlayer.GetProperty("level").ValueKind==JsonValueKind.Null,"approved card without fabricated progress");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(other.ToString()));
 using(var revoked=await http.PostAsJsonAsync(route+"playerprivacy/decision/"+actor,new{action="revoke"}))Check(revoked.IsSuccessStatusCode,"owner revokes");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token(actor.ToString()));
 Check(!(await Read("players/"+other)).GetProperty("allowed").GetBoolean(),"revoked card locked");

 string SubjectToken(Guid id, Guid subject) => new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken("test","test",
     [new Claim(JwtRegisteredClaimNames.Sub, subject.ToString()), new Claim(ClaimTypes.NameIdentifier, id.ToString()),
      new Claim(ClaimTypes.Name, "smoke-user"), new Claim(ClaimTypes.Role,"audit"), new Claim("mystic_session", Guid.NewGuid().ToString())],
     expires:DateTime.UtcNow.AddMinutes(5),signingCredentials:new SigningCredentials(new SymmetricSecurityKey(key),SecurityAlgorithms.HmacSha256)));
 await MessageNotificationSmoke.Run(http, store, actor, other, id => SubjectToken(id, id));
 http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", SubjectToken(actor, other));
 using(var conflict = await http.GetAsync(route+"notifications"))
     Check(conflict.StatusCode == System.Net.HttpStatusCode.Unauthorized, "conflicting account claims exposed notifications");
 foreach (var kind in new[] { "device", "service" })
 {
     http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", Token(actor.ToString(), "audit", kind));
     var expected = kind == "device" ? System.Net.HttpStatusCode.Forbidden : System.Net.HttpStatusCode.Unauthorized;
     using var feed = await http.GetAsync(route+"notifications");
     using var mark = await http.PostAsync(route+"notifications/"+Guid.NewGuid()+"/read", null);
     Check(feed.StatusCode == expected && mark.StatusCode == expected, "non-account credential reached notification handler");
 }
 http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", Token(actor.ToString()));
 // Existing schemas must be readable without any metadata write.
 var readOnly=new DynamicEntityStore(new SqliteConnectionStringBuilder{DataSource=Path.Combine(tmp,"node.db"),Mode=SqliteOpenMode.ReadOnly}.ConnectionString);
 Check((await readOnly.GetAsync<SocialProfile>(actor))?.Id==actor,"read-only existing profile");
 var savedNotices=(await readOnly.ListAsync<SocialNotification>()).Where(row=>row.Kind=="message").ToArray();
 Check(savedNotices.Count(row=>row.MessageId is null && row.SenderId is null)==2 &&
     savedNotices.Count(row=>row.MessageId is not null && row.SenderId is not null)==2,
     "read-only old and new message notifications");
 await EtherArtSmoke.Run(http, app.Services.GetRequiredService<NodeState>(), actor, other, Token(actor.ToString()), Token(other.ToString()));
 var file=Path.Combine(tmp,"souls",Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(actor.ToString()))).ToLowerInvariant()+".json");
 var legacy=JsonSerializer.Serialize(new{userId=actor.ToString(),soulId="legacy",created=DateTimeOffset.UtcNow,state="EgoShard"});
 await File.WriteAllTextAsync(file,legacy);
 me=await Read("me");Check(me.GetProperty("game").GetProperty("level").GetInt32()==1,"legacy missing collections");
 await File.WriteAllTextAsync(file,"{damaged");
 using(var failed=await http.GetAsync(route+"me"))Check((int)failed.StatusCode==503,"storage fault must be traceable");
 Check(await File.ReadAllTextAsync(file)=="{damaged","damaged data must never be overwritten");
 Check((await Read("profile")).GetProperty("id").GetGuid()==actor,"basic profile independent from game file");
 http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token("not-a-guid"));
 using(var invalid=await http.GetAsync(route+"notifications"))Check((int)invalid.StatusCode==401,"invalid account identity must not produce 500");
 builder.Configuration["DevelopmentTeam:OwnerId"] = actor.ToString();
 await QuestProposalSmoke.Run(http, app.Services, provider, actor, other, Token);
 Console.WriteLine("Collective HTTP, notifications isolation, read-only schemas and legacy profile recovery passed");
}finally{await app.StopAsync();SqliteConnection.ClearAllPools();Directory.Delete(tmp,true);}
