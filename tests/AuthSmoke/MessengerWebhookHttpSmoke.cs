using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Api.Auth.Controllers;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;

/// <summary>Actual loopback webhook routes with fake provider transports and an isolated SQLite account.</summary>
internal static class MessengerWebhookHttpSmoke
{
    private sealed class Hasher : IPasswordHasher
    {
        public string Hash(string password) => "fixture:" + password;
        public bool Verify(string password, string hash) => Hash(password) == hash;
    }
    private sealed class ProviderFixture : HttpMessageHandler
    {
        public int TelegramCalls, VkCalls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var uri = request.RequestUri!;
            var body = await request.Content!.ReadAsStringAsync(ct);
            string response;
            if (uri.Host == "api.telegram.org" && uri.AbsolutePath.EndsWith("/sendMessage") && body.Contains("chat_id=42"))
            {
                TelegramCalls++; response = "{\"ok\":true}";
            }
            else if (uri.Host == "api.vk.com" && uri.AbsolutePath == "/method/messages.send" && body.Contains("peer_id=42"))
            {
                VkCalls++; response = "{\"response\":1}";
            }
            else throw new InvalidOperationException("Unexpected synthetic provider request");
            return new(HttpStatusCode.OK) { Content = new StringContent(response, Encoding.UTF8, "application/json") };
        }
    }
    public static async Task Run()
    {
        void Check(bool ok,string label) { if (!ok) throw new Exception("Messenger webhook HTTP: " + label); }
        var dir = Directory.CreateTempSubdirectory("mysticego-messenger-http-");
        var secretTg = new string('t',32); var secretVk = new string('v',32);
        var tg = new MessengerRealm("telegram","123"); var vk = new MessengerRealm("vk","456");
        var account = new User { Login = "messenger-fixture", PasswordHash = new Hasher().Hash("fixture-password") };
        var session = Guid.NewGuid();
        try
        {
            var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = [], EnvironmentName = "Testing" });
            // Never inherit a developer's real credentials or deployment configuration.
            builder.Configuration.Sources.Clear();
            builder.Configuration.AddInMemoryCollection(new Dictionary<string,string?> {
                ["Messenger:Telegram:BotId"] = "123", ["Messenger:Telegram:WebhookSecret"] = secretTg,
                ["Messenger:Telegram:AccessToken"] = "123:" + new string('a',32),
                ["Messenger:Vk:BotId"] = "456", ["Messenger:Vk:WebhookSecret"] = secretVk,
                ["Messenger:Vk:AccessToken"] = new string('b',32), ["Messenger:Vk:Confirmation"] = "fixture-confirmation"
            });
            builder.Logging.ClearProviders();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Services.AddControllers().AddApplicationPart(typeof(MessengerWebhookController).Assembly);
            builder.Services.AddAuthorization();
            builder.Services.AddRateLimiter(o => o.AddFixedWindowLimiter("messenger-webhook", x => {
                x.PermitLimit = 120; x.Window = TimeSpan.FromMinutes(1); x.QueueLimit = 0;
            }));
            builder.Services.AddDbContext<AuthDbContext>(o => o.UseSqlite("Data Source=" + Path.Combine(dir.FullName,"fixture.sqlite")));
            builder.Services.AddSingleton(TimeProvider.System);
            builder.Services.AddSingleton<IPasswordHasher,Hasher>();
            builder.Services.AddScoped<MessengerIdentityService>();
            builder.Services.AddScoped<MessengerIngress>();
            builder.Services.AddScoped<ChatRpRuntime>();
            builder.Services.AddScoped<ChatRpConsentService>();
            builder.Services.AddScoped<ChatRpPreferences>();
            using var provider = new ProviderFixture();
            builder.Services.AddSingleton(new MessengerOutbound(provider));
            // No fallback network handler even if the group feature is accidentally enabled.
            builder.Services.AddSingleton(new ChatRpMembership(new ProviderFixture()));
            builder.Services.AddSingleton(new ChatRpOutbound(new ProviderFixture()));
            builder.Services.AddScoped<ChatRpGroupDispatch>();
            builder.Services.AddScoped<MessengerDispatch>();
            await using var app = builder.Build();
            app.UseRouting(); app.UseRateLimiter(); app.UseAuthorization(); app.MapControllers();
            string tgCode, vkCode;
            await using (var scope = app.Services.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                await db.Database.EnsureCreatedAsync();
                db.Users.Add(account);
                db.RefreshTokens.Add(new RefreshToken { UserId = account.Id, SessionId = session, Token = "fixture", ExpiresAt = DateTime.UtcNow.AddHours(1) });
                await db.SaveChangesAsync();
                var ids = scope.ServiceProvider.GetRequiredService<MessengerIdentityService>();
                tgCode = (await ids.Start(account.Id,session,tg,"fixture-password"))!;
                vkCode = (await ids.Start(account.Id,session,vk,"fixture-password"))!;
                Check(tgCode is not null && vkCode is not null,"fixture link intents");
            }
            await app.StartAsync();
            using var http = new HttpClient { BaseAddress = new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()) };
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            object Telegram(string text,int id=1,string chat="private",bool isBot=false,long? date=null) => new {
                update_id=id,message=new { date=date??now,text,from=new{id=42,is_bot=isBot},chat=new{id=42,type=chat} }
            };
            object Vk(string text,string id="event-1",int group=456,long peer=42,string? secret=null) => new {
                type="message_new",group_id=group,secret=secret??secretVk,event_id=id,
                @object=new{message=new{date=now,text,from_id=42,peer_id=peer,@out=0}}
            };
            async Task<(HttpStatusCode Status,string Body)> Post(string channel, object payload,string? header=null)
            {
                using var request = new HttpRequestMessage(HttpMethod.Post,"/api/auth/messenger/webhook/"+channel) {Content=JsonContent.Create(payload)};
                if(header is not null) request.Headers.Add("X-Telegram-Bot-Api-Secret-Token",header);
                using var response = await http.SendAsync(request);
                return (response.StatusCode,await response.Content.ReadAsStringAsync());
            }
            Check((await Post("telegram",Telegram("/help"),secretTg)).Status==HttpStatusCode.NotFound,"disabled Telegram");
            Check((await Post("vk",Vk("/help"))).Status==HttpStatusCode.NotFound,"disabled VK");
            builder.Configuration["Messenger:Telegram:Enabled"]="true";
            builder.Configuration["Messenger:Vk:Enabled"]="true";
            Check((await Post("telegram",Telegram("/link "+tgCode),"wrong")).Status==HttpStatusCode.Unauthorized,"wrong Telegram secret");
            Check((await Post("vk",Vk("/link "+vkCode,group:999))).Status==HttpStatusCode.Unauthorized,"wrong VK community");
            Check((await Post("vk",Vk("/help",secret:"wrong"))).Status==HttpStatusCode.Unauthorized,"wrong VK secret");
            Check(await Post("vk",new { type="confirmation",group_id=456,secret=secretVk })==(HttpStatusCode.OK,"fixture-confirmation"),"VK confirmation protocol");
            Check(await Post("vk",Vk("/link "+vkCode,peer:2000000001))==(HttpStatusCode.OK,"ok"),"group acknowledged without private link");
            Check((await Post("telegram",Telegram("/link "+tgCode,chat:"group"),secretTg)).Status==HttpStatusCode.OK,"group denied without private link");
            Check((await Post("telegram",Telegram("/link "+tgCode,isBot:true),secretTg)).Status==HttpStatusCode.OK,"bot denied");
            Check((await Post("telegram",Telegram("/link "+tgCode,date:now-660),secretTg)).Status==HttpStatusCode.OK,"stale denied");
            await using (var scope = app.Services.CreateAsyncScope())
            {
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                Check(await db.MessengerEventReceipts.CountAsync()==0,"unauthorized/group/stale leave no receipt");
            }
            Check((await Post("telegram",Telegram("/start "+tgCode),secretTg)).Status==HttpStatusCode.OK,"Telegram link ingress");
            Check(await Post("vk",Vk("/link "+vkCode))==(HttpStatusCode.OK,"ok"),"VK link ingress");
            Check(provider.TelegramCalls==0&&provider.VkCalls==0,"reply independent and default off");
            await using (var scope = app.Services.CreateAsyncScope())
            {
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                var ids=scope.ServiceProvider.GetRequiredService<MessengerIdentityService>();
                Check(await db.ExternalIdentities.CountAsync()==0,"receipt is not account link");
                var t=await ids.Candidate(account.Id,session,tg,tgCode!); var v=await ids.Candidate(account.Id,session,vk,vkCode!);
                Check(t is not null&&v is not null&&t.Realm!=v.Realm,"distinct bot realms");
                Check(await ids.Confirm(account.Id,session,tg,tgCode!,t!,"fixture-password")==ExternalIdentityLinkResult.Linked,"Telegram explicit confirm");
                Check(await ids.Confirm(account.Id,session,vk,vkCode!,v!,"fixture-password")==ExternalIdentityLinkResult.Linked,"VK explicit confirm");
                Check(await db.ExternalIdentities.CountAsync(x=>x.UserId==account.Id)==2,"same account two independent channels");
            }
            builder.Configuration["Messenger:Telegram:ReplyEnabled"]="true";
            builder.Configuration["Messenger:Vk:ReplyEnabled"]="true";
            await Post("telegram",Telegram("/status",2),secretTg); await Post("telegram",Telegram("/status",2),secretTg);
            await Post("vk",Vk("/status","event-2")); await Post("vk",Vk("/status","event-2"));
            Check(provider.TelegramCalls==1&&provider.VkCalls==1,"one outbound attempt per valid event");
            await Post("telegram",Telegram("/talk NPC",3),secretTg); await Post("vk",Vk("/nearby","event-3"));
            await using (var scope=app.Services.CreateAsyncScope())
            {
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                Check(await db.MessengerEventReceipts.CountAsync()==6,"private durable dedup receipts");
                Check(await db.MessengerWorldCommands.CountAsync()==0&&await db.ChatRpDeliveries.CountAsync()==0,"disabled world and group gates");
            }
            Check(provider.TelegramCalls==1&&provider.VkCalls==1,"no unconfigured world or group reply");
            builder.Configuration["Messenger:Vk:Transport"]="LongPoll";
            builder.Configuration["Messenger:Telegram:Transport"]="LongPoll";
            Check((await Post("vk",Vk("/status","event-4"))).Status==HttpStatusCode.NotFound,"VK callback disabled in polling mode");
            Check((await Post("telegram",Telegram("/status",4),secretTg)).Status==HttpStatusCode.NotFound,"Telegram callback disabled in polling mode");
            Check(provider.TelegramCalls==1&&provider.VkCalls==1,"mutually exclusive transport");
            await app.StopAsync();
            Console.WriteLine("PASS: Telegram/VK actual loopback webhook, disabled/secret/realm, VK confirmation, two-channel explicit link, dedup and fake private reply; world and group remain off");
        }
        finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); dir.Delete(true); }
    }
}
