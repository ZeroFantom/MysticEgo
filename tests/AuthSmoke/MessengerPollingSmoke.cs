using System.Net;
using System.Text;
using System.Text.Json;
using Api.Auth.Controllers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;

internal static class MessengerPollingSmoke
{
    private sealed class Hasher:IPasswordHasher
    {
        public string Hash(string password)=>"fixture:"+password;
        public bool Verify(string password,string hash)=>Hash(password)==hash;
    }
    private sealed class Provider:HttpMessageHandler
    {
        private readonly Queue<Func<HttpRequestMessage,CancellationToken,Task<HttpResponseMessage>>> replies=new();
        public int Calls;
        public void Add(string host,string path,string expect,object body,HttpStatusCode status=HttpStatusCode.OK)
        {
            replies.Enqueue(async(request,ct)=>{
                Check(request.RequestUri!.Host==host&&request.RequestUri.AbsolutePath==path,"fixed provider destination");
                var form=request.Content is null?request.RequestUri.Query:await request.Content.ReadAsStringAsync(ct);
                Check(form.Contains(expect,StringComparison.Ordinal),"exact provider cursor/scope");
                return new HttpResponseMessage(status){Content=new StringContent(JsonSerializer.Serialize(body),Encoding.UTF8,"application/json")};
            });
        }
        public Task Block()
        {
            var started=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            replies.Enqueue(async(_,ct)=>{started.SetResult();await Task.Delay(Timeout.Infinite,ct);throw new InvalidOperationException();});
            return started.Task;
        }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {Calls++;Check(replies.Count!=0,"unexpected network request (fixture only)");return replies.Dequeue()(request,ct);}
        public bool Empty=>replies.Count==0;
    }
    private static void Check(bool ok,string label){if(!ok)throw new Exception("Messenger polling: "+label);}
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("messenger-polling-");var services=new ServiceCollection();
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["Messenger:Vk:Transport"]="LongPoll",["Messenger:Vk:BotId"]="456",["Messenger:Vk:AccessToken"]=new string('v',32),
            ["Messenger:Telegram:Transport"]="LongPoll",["Messenger:Telegram:BotId"]="123",["Messenger:Telegram:AccessToken"]="123:"+new string('t',32)
        }).Build();
        var tg=new MessengerRealm("telegram","123");var vk=new MessengerRealm("vk","456");
        using var provider=new Provider();using var client=new MessengerPollingClient(provider);using var replies=new Provider();using var outbound=new MessengerOutbound(replies);
        services.AddSingleton<IConfiguration>(config);services.AddSingleton(TimeProvider.System);services.AddSingleton<IPasswordHasher,Hasher>();
        services.AddDbContext<AuthDbContext>(o=>o.UseSqlite("Data Source="+Path.Combine(dir.FullName,"fixture.sqlite")));
        services.AddScoped<MessengerPollCursor>();services.AddScoped<MessengerIdentityService>();services.AddScoped<MessengerIngress>();
        services.AddScoped<ChatRpRuntime>();services.AddScoped<ChatRpConsentService>();services.AddScoped<ChatRpPreferences>();
        services.AddSingleton(outbound);services.AddSingleton(new ChatRpMembership(new Provider()));services.AddSingleton(new ChatRpOutbound(new Provider()));
        services.AddScoped<ChatRpGroupDispatch>();services.AddScoped<MessengerDispatch>();
        var account=new User{Login="poll-fixture",PasswordHash=new Hasher().Hash("fixture-password")};var session=Guid.NewGuid();
        try
        {
            await using var di=services.BuildServiceProvider();using var worker=new MessengerPollingWorker(config,di.GetRequiredService<IServiceScopeFactory>(),client,TimeProvider.System,NullLogger<MessengerPollingWorker>.Instance);
            var vs=new MessengerPollingWorker.State();var ts=new MessengerPollingWorker.State();string vc,tc;
            await using(var scope=di.CreateAsyncScope())
            {
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();await db.Database.EnsureCreatedAsync();
                await db.Database.ExecuteSqlRawAsync("DROP TABLE messenger_poll_checkpoints");await AccountSecuritySchema.UpgradeAsync(db,default);await AccountSecuritySchema.UpgradeAsync(db,default);
                db.Users.Add(account);db.RefreshTokens.Add(new RefreshToken{UserId=account.Id,SessionId=session,Token="fixture",ExpiresAt=DateTime.UtcNow.AddHours(1)});await db.SaveChangesAsync();
                var ids=scope.ServiceProvider.GetRequiredService<MessengerIdentityService>();vc=(await ids.Start(account.Id,session,vk,"fixture-password"))!;tc=(await ids.Start(account.Id,session,tg,"fixture-password"))!;
            }
            var now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            object Vk(string text,string id="event-1",int group=456,long peer=42)=>new{type="message_new",group_id=group,event_id=id,@object=new{message=new{date=now,text,from_id=42,peer_id=peer,@out=0}}};
            object Tg(string text,int id=7,string chat="private")=>new{update_id=id,message=new{date=now,text,from=new{id=42,is_bot=false},chat=new{id=42,type=chat}}};
            void Open(string cursor,string key="mock-key",string server="https://lp.vk.com/wh_fixture")=>provider.Add("api.vk.com","/method/groups.getLongPollServer","group_id=456",new{response=new{server,key,ts=cursor}});
            void VkPoll(string cursor,object body)=>provider.Add("lp.vk.com","/wh_fixture","ts="+cursor,body);
            var tgPath="/bot123:"+new string('t',32)+"/getUpdates";
            void TgPoll(string expect,object body,HttpStatusCode status=HttpStatusCode.OK)=>provider.Add("api.telegram.org",tgPath,expect,body,status);
            async Task<MessengerPollCheckpoint?> Row(MessengerRealm realm){await using var scope=di.CreateAsyncScope();return await scope.ServiceProvider.GetRequiredService<AuthDbContext>().MessengerPollCheckpoints.AsNoTracking().SingleOrDefaultAsync(x=>x.Provider==realm.Provider&&x.BotId==realm.BotId);}
            async Task<int> Receipts(){await using var scope=di.CreateAsyncScope();return await scope.ServiceProvider.GetRequiredService<AuthDbContext>().MessengerEventReceipts.CountAsync();}
            async Task Release(MessengerRealm realm,Guid owner){await using var scope=di.CreateAsyncScope();await scope.ServiceProvider.GetRequiredService<MessengerPollCursor>().Release(realm,owner,default);}
            Check(await worker.Step("vk",vs,default)==MessengerPollingWorker.StepResult.Inactive&&await worker.Step("telegram",ts,default)==MessengerPollingWorker.StepResult.Inactive&&provider.Calls==0,"default off, no network");
            config["Messenger:Vk:Enabled"]="true";config["Messenger:Telegram:Enabled"]="true";
            Check(MessengerConfiguration.Read(config,"vk") is {Secret:null}&&MessengerConfiguration.Read(config,"telegram") is {Secret:null},"poll links enabled without webhook secret");
            Open("100");VkPoll("100",new{ts="101",updates=new[]{Vk("/link "+vc),Vk("/link "+vc),Vk("/link "+vc,"wrong",999)}});
            Check(await worker.Step("vk",vs,default)==MessengerPollingWorker.StepResult.Success&&(await Row(vk))?.Cursor=="101"&&await Receipts()==1,"VK exact group, duplicate durable receipt, cursor after dispatch");
            await using(var scope=di.CreateAsyncScope())
            {
                var ids=scope.ServiceProvider.GetRequiredService<MessengerIdentityService>();var candidate=await ids.Candidate(account.Id,session,vk,vc);
                Check(candidate is not null&&await ids.Confirm(account.Id,session,vk,vc,candidate!,"fixture-password")==ExternalIdentityLinkResult.Linked,"explicit VK confirm");
                Check(await scope.ServiceProvider.GetRequiredService<MessengerPollCursor>().Claim(vk,Guid.NewGuid(),default) is null,"second worker cannot claim live lease");
            }
            VkPoll("101",new{failed=1,ts=102});Check(await worker.Step("vk",vs,default)==MessengerPollingWorker.StepResult.Resync&&(await Row(vk))?.Cursor=="102","VK failed1 moves cursor");
            VkPoll("102",new{failed=2});Check(await worker.Step("vk",vs,default)==MessengerPollingWorker.StepResult.Resync&&(await Row(vk))?.Cursor=="102","VK failed2 retains cursor");
            Open("999","next-key");VkPoll("102",new{failed=3});Check(await worker.Step("vk",vs,default)==MessengerPollingWorker.StepResult.Resync,"VK failed3 refreshes session and cursor");
            Open("200","third-key");VkPoll("200",new{ts="201",updates=Array.Empty<object>()});Check(await worker.Step("vk",vs,default)==MessengerPollingWorker.StepResult.Success&&(await Row(vk))?.Cursor=="201","VK recovery new cursor");
            await Release(vk,vs.Owner);vs=new();Open("999","restart-key");VkPoll("201",new{ts="202",updates=new[]{Vk("/link "+vc)}});
            Check(await worker.Step("vk",vs,default)==MessengerPollingWorker.StepResult.Success&&(await Row(vk))?.Cursor=="202"&&await Receipts()==1,"VK restart retains cursor and dedup");
            VkPoll("202",new{failed=99});Check(await worker.Step("vk",vs,default)==MessengerPollingWorker.StepResult.Error&&(await Row(vk))?.Cursor=="202","unknown VK failure preserves checkpoint");
            Open("100",server:"https://lp.vk.com.evil.invalid/wh");Check(await client.OpenVk(vk,new string('v',32),default) is null,"deny lookalike poll host");
            foreach(var bad in new[]{"http://lp.vk.com/wh","https://127.0.0.1/wh","https://lp.vk.com:444/wh","https://x@lp.vk.com/wh","https://lp.vk.com/wh?a=x","https://lp.vk.com/%2fwh"})Check(MessengerPollingClient.VkServer(bad) is null,"deny unsafe VK long poll URI");
            TgPoll("allowed_updates=",new{ok=true,result=new[]{Tg("/start "+tc),Tg("/start "+tc),Tg("/link "+tc,8,"group")}});
            Check(await worker.Step("telegram",ts,default)==MessengerPollingWorker.StepResult.Success&&(await Row(tg))?.Cursor=="9"&&await Receipts()==2,"Telegram offset highest+1, private receipt only");
            await using(var scope=di.CreateAsyncScope())
            {
                var ids=scope.ServiceProvider.GetRequiredService<MessengerIdentityService>();var candidate=await ids.Candidate(account.Id,session,tg,tc);
                Check(candidate is not null&&await ids.Confirm(account.Id,session,tg,tc,candidate!,"fixture-password")==ExternalIdentityLinkResult.Linked,"Telegram same account explicit confirm");
                Check(await scope.ServiceProvider.GetRequiredService<AuthDbContext>().ExternalIdentities.CountAsync(x=>x.UserId==account.Id)==2,"separate provider realms");
            }
            Check(replies.Calls==0,"outbound default off");config["Messenger:Telegram:ReplyEnabled"]="true";
            replies.Add("api.telegram.org","/bot123:"+new string('t',32)+"/sendMessage","chat_id=42",new{ok=true});
            TgPoll("offset=9",new{ok=true,result=new[]{Tg("/status",9),Tg("/status",9)}});
            Check(await worker.Step("telegram",ts,default)==MessengerPollingWorker.StepResult.Success&&(await Row(tg))?.Cursor=="10"&&replies.Calls==1,"one permitted outbound reply");
            await Release(tg,ts.Owner);ts=new();TgPoll("offset=10",new{ok=false},HttpStatusCode.Conflict);
            Check(await worker.Step("telegram",ts,default)==MessengerPollingWorker.StepResult.Conflict&&(await Row(tg))?.Cursor=="10","existing webhook conflict no deletion; restart offset preserved");
            TgPoll("offset=10",new{ok=true,result=new[]{Tg("/status",9)}});Check(await worker.Step("telegram",ts,default)==MessengerPollingWorker.StepResult.Success&&replies.Calls==1,"old offset event rejected");
            var started=provider.Block();using(var cancel=new CancellationTokenSource(TimeSpan.FromSeconds(10)))
            {
                var pending=worker.Step("telegram",ts,cancel.Token);
                await started.WaitAsync(TimeSpan.FromSeconds(5));cancel.Cancel();
                try{await pending;throw new Exception("Polling did not respect cancellation");}catch(OperationCanceledException) when(cancel.IsCancellationRequested){}
            }
            Check((await Row(tg))?.Cursor=="10","cancellation does not advance cursor");config["Messenger:Telegram:AccessToken"]="124:"+new string('t',32);
            Check(await worker.Step("telegram",ts,default)==MessengerPollingWorker.StepResult.Inactive,"wrong Telegram token rejected");Check(provider.Empty&&replies.Empty,"all fixture calls only");
            Console.WriteLine("PASS: VK and Telegram native polling synthetic provider, fixed HTTPS, exact realm, persistent cursor/lease, failure1/2/3, restart/dedup, no webhook mutation, independent reply, cancellation");
        }
        finally{Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();dir.Delete(true);}
    }
}
