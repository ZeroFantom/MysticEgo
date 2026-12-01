using System.Net;
using MysticEgo.Distributed;

internal static class LiveAccountSessionSmoke
{
    private sealed class Handler(HttpStatusCode status,bool fail=false,Uri? final=null):HttpMessageHandler
    {
        public int Calls {get;private set;}
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Calls++;
            if(request.RequestUri?.AbsoluteUri!="https://auth.example.invalid/api/auth/sessions/validate"||
               request.Method!=HttpMethod.Get||request.Headers.Authorization?.Scheme!="Bearer"||
               request.Headers.Authorization.Parameter!="fixture.jwt.signature"||request.Content!=null||
               request.Headers.CacheControl?.NoStore!=true||request.Headers.CacheControl?.NoCache!=true)
                throw new Exception("Invalid remote session request");
            if(fail)throw new HttpRequestException("Fixture network unavailable");
            return Task.FromResult(new HttpResponseMessage(status){RequestMessage=final is null?request:new HttpRequestMessage(HttpMethod.Get,final)});
        }
    }

    private sealed class DeviceHandler(Guid identity):HttpMessageHandler
    {
        public int Calls {get;private set;}
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Calls++;
            if(request.RequestUri?.AbsoluteUri!=$"https://auth.example.invalid/api/auth/devices/validate/{identity:D}/agent"||
                request.Headers.Authorization?.Parameter!="fixture.jwt.signature"||request.Method!=HttpMethod.Get||
                request.Headers.CacheControl?.NoStore!=true)
                throw new Exception("Invalid live device request");
            if(Calls==3)throw new HttpRequestException("Fixture unavailable");
            return Task.FromResult(new HttpResponseMessage(Calls==1?HttpStatusCode.NoContent:HttpStatusCode.Unauthorized));
        }
    }

    public static async Task Run()
    {
        var device=Guid.NewGuid();
        var deviceHandler=new DeviceHandler(device);
        using(var deviceClient=new HttpClient(deviceHandler))
        {
            var check=new LiveDeviceValidation(deviceClient,"https://auth.example.invalid");
            if(await check.CheckAsync(device,"invalid","Bearer fixture.jwt.signature",default)!=LiveSessionResult.Rejected||
                deviceHandler.Calls!=0)throw new Exception("Invalid device kind forwarded");
            if(await check.CheckAsync(device,"agent","Bearer fixture.jwt.signature",default)!=LiveSessionResult.Active||
                await check.CheckAsync(device,"agent","Bearer fixture.jwt.signature",default)!=LiveSessionResult.Rejected||
                await check.CheckAsync(device,"agent","Bearer fixture.jwt.signature",default)!=LiveSessionResult.Unavailable||
                deviceHandler.Calls!=3)throw new Exception("Device validation cached or failed open");
        }
        // A strict node must never reach unmanaged allow or legacy positive cache,
        // even if its scoped client is missing due to misconfiguration.
        var strictNode=new NodeOptions{Managed=false,RequireFreshPeerAdmission=true};
        var strictPeer=new PeerAdmission(strictNode,null!,null!);
        if(await strictPeer.Allow(Guid.NewGuid(),default))throw new Exception("Unmanaged strict peer allowed");
        strictNode.Managed=true;
        if(await strictPeer.Allow(Guid.NewGuid(),default)||await strictPeer.Allow(Guid.Empty,default))
            throw new Exception("Strict peer fell back without scoped client");
        // A running MCP operation must receive cooperative cancellation on revocation.
        var checks=0;var cancelled=false;
        var revoked=await McpLiveOperation.RunAsync(
            _=>Task.FromResult(Interlocked.Increment(ref checks)==1?LiveSessionResult.Active:LiveSessionResult.Rejected),
            async token=>
            {
                try{await Task.Delay(TimeSpan.FromSeconds(3),token);return "unexpected";}
                catch(OperationCanceledException){cancelled=true;throw;}
            },TimeSpan.FromMilliseconds(20),default);
        if(revoked.Authorization!=LiveSessionResult.Rejected||revoked.Value!=null||!cancelled)
            throw new Exception("MCP revocation did not cancel execution");
        var executed=false;
        var unavailable=await McpLiveOperation.RunAsync(
            _=>Task.FromResult(LiveSessionResult.Unavailable),
            _=>{executed=true;return Task.FromResult("unexpected");},TimeSpan.FromMilliseconds(20),default);
        if(unavailable.Authorization!=LiveSessionResult.Unavailable||executed)
            throw new Exception("MCP operation started without current authorization");
        checks=0;
        var hidden=await McpLiveOperation.RunAsync(
            _=>Task.FromResult(Interlocked.Increment(ref checks)==1?LiveSessionResult.Active:LiveSessionResult.Rejected),
            _=>Task.FromResult("private result"),TimeSpan.FromSeconds(1),default);
        if(hidden.Authorization!=LiveSessionResult.Rejected||hidden.Value!=null)
            throw new Exception("MCP result exposed after session revocation");
        // Strict MCP surfaces share the account boundary; no device credential may pass.
        foreach(var type in new[]{typeof(MysticEgo.Api.Orchestra.CapacityMcpController),
            typeof(MysticEgo.Api.Orchestra.Development.WorkspaceMcpController)})
            if(!type.IsDefined(typeof(RequireCurrentAccountAttribute),true))
                throw new Exception("MCP controller missing strict account boundary");
        // Receiver cancellation must survive reconnect without reviving an old command.
        var epoch=new Models.Commands.SignalR.Clients.AgentExecutionEpoch();
        if(epoch.Acquire(default)!=null)throw new Exception("Closed agent generation admitted work");
        epoch.Open();
        using var oldLease=epoch.Acquire(default)??throw new Exception("Agent generation not opened");
        epoch.Close();
        if(!oldLease.IsCancellationRequested||epoch.Acquire(default)!=null)
            throw new Exception("Disconnect did not cancel agent work");
        epoch.Open();
        using var newLease=epoch.Acquire(default)??throw new Exception("Agent reconnect not opened");
        if(newLease.IsCancellationRequested||!oldLease.IsCancellationRequested)
            throw new Exception("Reconnect revived old agent work");
        epoch.Close();
        if(!newLease.IsCancellationRequested)throw new Exception("Second generation not cancelled");
        // Addressed cancellation cannot affect another running command.
        epoch.Open();
        var firstId=Guid.NewGuid();var secondId=Guid.NewGuid();var earlyId=Guid.NewGuid();
        using var first=epoch.Acquire(firstId,default)??throw new Exception("Missing first lease");
        using var second=epoch.Acquire(secondId,default)??throw new Exception("Missing second lease");
        if(!epoch.Cancel(firstId)||!first.IsCancellationRequested||second.IsCancellationRequested)
            throw new Exception("Addressed cancellation not isolated");
        epoch.Cancel(earlyId);
        if(epoch.Acquire(earlyId,default)!=null||epoch.Acquire(firstId,default)!=null)
            throw new Exception("Cancelled or duplicate execution admitted");
        epoch.Close();
        if(!second.IsCancellationRequested)throw new Exception("Disconnect did not cancel addressed lease");
        epoch.Open();
        var acknowledgedId=Guid.NewGuid();var blockedId=Guid.NewGuid();
        using(var lease=epoch.Acquire(acknowledgedId,default)??throw new Exception("Missing cancellation lease"))
        {
            var ack=epoch.RequestCancellation(acknowledgedId);
            if(ack.ExecutionId!=acknowledgedId||ack.State!=Models.Commands.SignalR.ExecutionCancellationState.Requested||!lease.Token.IsCancellationRequested)
                throw new Exception("Incorrect cancellation receipt");
        }
        if(epoch.RequestCancellation(acknowledgedId).State!=Models.Commands.SignalR.ExecutionCancellationState.AlreadySeen||
            epoch.RequestCancellation(blockedId).State!=Models.Commands.SignalR.ExecutionCancellationState.StartBlocked||
            epoch.Acquire(blockedId,default)!=null)
            throw new Exception("Incorrect early or completed cancellation acknowledgement");
        epoch.Close();
        if(epoch.RequestCancellation(blockedId).State!=Models.Commands.SignalR.ExecutionCancellationState.Unavailable)
            throw new Exception("Closed connection acknowledged cancellation");
        // Portable synthetic effect: no native input, shell or real process termination.
        using(var aborted=new CancellationTokenSource())
        {
            aborted.Cancel();
            var effects=0;
            try
            {
                AgentEffectBoundary.Invoke(aborted.Token,()=>++effects);
                throw new Exception("Cancelled native effect executed");
            }
            catch(OperationCanceledException) when(aborted.IsCancellationRequested){}
            if(effects!=0||AgentEffectBoundary.Invoke(default,()=>++effects)!=1)
                throw new Exception("Effect boundary failed");
        }
        var ledgerDir=Directory.CreateTempSubdirectory("execution-ledger-");
        try
        {
            var ledgerPath=Path.Combine(ledgerDir.FullName,"execution.db");
            try
            {
                _=new SqliteExecutionReplayLedger(ledgerPath);
                throw new Exception("Missing ledger was silently created");
            }
            catch(Microsoft.Data.Sqlite.SqliteException){}
            SqliteExecutionReplayLedger.InitializeNew(ledgerPath);
            var one=new SqliteExecutionReplayLedger(ledgerPath);
            var two=new SqliteExecutionReplayLedger(ledgerPath);
            var execution=Guid.NewGuid();
            var results=await Task.WhenAll(Task.Run(()=>one.TryReserveAsync(execution,default)),
                Task.Run(()=>two.TryReserveAsync(execution,default)));
            if(results.Count(x=>x)!=1)throw new Exception("Duplicate durable reservation");
            var reopened=new SqliteExecutionReplayLedger(ledgerPath);
            // Restore an actual earlier local snapshot while keeping the independent
            // authority state. No system effects or network credentials in this fixture.
            var snapshotPath=Path.Combine(ledgerDir.FullName,"earlier.db");
            SqliteExecutionReplayLedger.InitializeNew(snapshotPath);
            var authority=new TestExecutionAuthority();
            var fence=new Models.Commands.SignalR.Clients.AuthorityFencedExecutionLedger(reopened,authority);
            var fencedId=Guid.NewGuid();
            if(!await fence.TryReserveAsync(fencedId,default)||!await fence.TryStartAsync(fencedId,default))
                throw new Exception("Initial authority fenced start denied");
            var restored=new Models.Commands.SignalR.Clients.AuthorityFencedExecutionLedger(
                new SqliteExecutionReplayLedger(snapshotPath),authority);
            if(!await restored.TryReserveAsync(fencedId,default)||await restored.TryStartAsync(fencedId,default))
                throw new Exception("Local rollback bypassed independent authority");
            var cancelledId=Guid.NewGuid();
            await fence.RecordCancellationAsync(cancelledId,false,default);
            if(!await restored.TryReserveAsync(cancelledId,default)||await restored.TryStartAsync(cancelledId,default))
                throw new Exception("Rollback revived early cancellation");
            authority.Available=false;
            var unavailableId=Guid.NewGuid();
            if(!await restored.TryReserveAsync(unavailableId,default))throw new Exception("Fixture reservation failed");
            try
            {
                await restored.TryStartAsync(unavailableId,default);
                throw new Exception("Unavailable independent authority allowed execution");
            }
            catch(IOException){}
            authority.Available=true;
            var blocked=Guid.NewGuid();
            await reopened.RecordCancellationAsync(blocked,false,default);
            if(await one.TryReserveAsync(blocked,default)||await two.TryStartAsync(blocked,default))
                throw new Exception("Durable early cancellation did not block start");
            var running=Guid.NewGuid();
            if(!await one.TryReserveAsync(running,default)||!await one.TryStartAsync(running,default)||
                await two.TryStartAsync(running,default))
                throw new Exception("Durable lifecycle start was not single-use");
            await two.RecordCancellationAsync(running,true,default);
            await one.RecordOutcomeAsync(running,Models.Commands.SignalR.Clients.ExecutionLedgerOutcome.ReturnedAfterCancellation,default);
            if(await reopened.TryReserveAsync(running,default)||await reopened.TryStartAsync(running,default))
                throw new Exception("Terminal execution was replayed");
            using(var inspect=new Microsoft.Data.Sqlite.SqliteConnection("Data Source="+ledgerPath))
            {
                inspect.Open();
                using var query=inspect.CreateCommand();
                query.CommandText="SELECT state||':'||cancel_requested FROM execution_reservations WHERE execution_id=$id";
                query.Parameters.AddWithValue("$id",running.ToString("D"));
                if((string?)query.ExecuteScalar()!="returned_after_cancellation:1")
                    throw new Exception("Durable cancellation/outcome missing");
            }
            if(await reopened.TryReserveAsync(execution,default)||
                !await reopened.TryReserveAsync(Guid.NewGuid(),default))
                throw new Exception("Durable reservation did not survive reopen");
            try
            {
                SqliteExecutionReplayLedger.InitializeNew(ledgerPath);
                throw new Exception("Existing ledger was reinitialized");
            }
            catch(IOException){}
        }
        finally{ledgerDir.Delete(true);}
        // Transport contract: fixed HTTPS installation, exact single-use response, no retry.
        var installation=Guid.NewGuid();var executionProbe=Guid.NewGuid();
        var authorityHandler=new ExecutionAuthorityHandler(installation,executionProbe);
        using(var authorityHttp=new HttpClient(authorityHandler))
        using(var remoteAuthority=new HttpsExecutionReservationAuthority("https://authority.example.invalid",installation,
            _=>Task.FromResult("fixture.jwt.signature"),authorityHttp))
        {
            var digest=new string('A',64);
            if(await remoteAuthority.TryConsumeAsync(executionProbe,default)||authorityHandler.Calls!=0||
                !await remoteAuthority.TryConsumeBoundAsync(executionProbe,digest,default)||
                await remoteAuthority.TryConsumeBoundAsync(executionProbe,digest,default))
                throw new Exception("Execution authority response mapping failed");
            foreach(var status in new[]{HttpStatusCode.OK,HttpStatusCode.Forbidden,HttpStatusCode.Redirect,
                HttpStatusCode.ServiceUnavailable,HttpStatusCode.TooManyRequests})
            {
                authorityHandler.Status=status;
                var before=authorityHandler.Calls;
                try
                {
                    await remoteAuthority.TryConsumeBoundAsync(executionProbe,digest,default);
                    throw new Exception("Unconfirmed authority response accepted");
                }
                catch(InvalidOperationException){}
                if(authorityHandler.Calls!=before+1)throw new Exception("Authority request retried");
            }
        }
        // The shared consume route is explicitly authenticated and never an MCP tool.
        var authorityController=typeof(ExecutionAuthorityController);
        if(!authorityController.IsDefined(typeof(Microsoft.AspNetCore.Authorization.AuthorizeAttribute),true))
            throw new Exception("Execution consume route missing authentication");
        // Dispatcher registration is not a public route; Agent cannot call it.
        if(authorityController.GetMethods().Any(m=>m.Name=="RegisterAsync"))
            throw new Exception("Public execution registration exposed");
        var endpoint=LiveAccountSession.Endpoint("https://auth.example.invalid");
        foreach(var invalid in new[]{"http://auth.example.invalid","https://user@auth.example.invalid",
            "https://auth.example.invalid/path","https://auth.example.invalid/?x=1","https://auth.example.invalid/#x"})
        {
            try { LiveAccountSession.Endpoint(invalid); }
            catch(InvalidOperationException){continue;}
            throw new Exception("Untrusted Auth endpoint accepted");
        }
        foreach(var (code,expected) in new[]{
            (HttpStatusCode.NoContent,LiveSessionResult.Active),
            (HttpStatusCode.Unauthorized,LiveSessionResult.Rejected),
            (HttpStatusCode.Forbidden,LiveSessionResult.Rejected),
            (HttpStatusCode.OK,LiveSessionResult.Unavailable),
            (HttpStatusCode.Redirect,LiveSessionResult.Unavailable),
            (HttpStatusCode.TooManyRequests,LiveSessionResult.Unavailable),
            (HttpStatusCode.InternalServerError,LiveSessionResult.Unavailable)})
        {
            var handler=new Handler(code);
            using var client=new HttpClient(handler);
            if(await LiveAccountSession.CheckAsync(client,endpoint,"Bearer fixture.jwt.signature",default)!=expected||handler.Calls!=1)
                throw new Exception("Incorrect remote session status");
        }
        using(var redirected=new HttpClient(new Handler(HttpStatusCode.NoContent,final:new Uri("https://other.example.invalid/api/auth/sessions/validate"))))
            if(await LiveAccountSession.CheckAsync(redirected,endpoint,"Bearer fixture.jwt.signature",default)!=LiveSessionResult.Unavailable)
                throw new Exception("A successful response from a different endpoint was accepted");
        var network=new Handler(HttpStatusCode.NoContent,true);
        using(var client=new HttpClient(network))
        {
            foreach(var bad in new string?[]{null,"Basic fixture","Bearer bad,token","Bearer "+new string('x',16385)})
                if(await LiveAccountSession.CheckAsync(client,endpoint,bad,default)!=LiveSessionResult.Rejected)
                    throw new Exception("Invalid bearer accepted");
            if(network.Calls!=0)throw new Exception("Invalid bearer forwarded");
            if(await LiveAccountSession.CheckAsync(client,endpoint,"Bearer fixture.jwt.signature",default)!=LiveSessionResult.Unavailable)
                throw new Exception("Network failure did not fail closed");
        }
        // Strict account boundaries must not fall through on missing, duplicate or wrong token claims.
        System.Security.Claims.ClaimsPrincipal Principal(bool auth,params (string Type,string Value)[] claims)=>
            new(new System.Security.Claims.ClaimsIdentity(claims.Select(x=>new System.Security.Claims.Claim(x.Type,x.Value)),auth?"fixture":null));
        void ExpectDevice(System.Security.Claims.ClaimsPrincipal user,LiveDeviceBoundary.Decision expected)
        {
            if(LiveDeviceBoundary.Decide(user)!=expected)throw new Exception("Incorrect device boundary decision");
        }
        ExpectDevice(Principal(false,("token_use","device")),LiveDeviceBoundary.Decision.Skip);
        ExpectDevice(Principal(true),LiveDeviceBoundary.Decision.Skip);
        ExpectDevice(Principal(true,("token_use","account")),LiveDeviceBoundary.Decision.Skip);
        ExpectDevice(Principal(true,("token_use","service")),LiveDeviceBoundary.Decision.Skip);
        ExpectDevice(Principal(true,("token_use","device")),LiveDeviceBoundary.Decision.Validate);
        ExpectDevice(Principal(true,("token_use","device"),("token_use","account")),LiveDeviceBoundary.Decision.Reject);
        ExpectDevice(Principal(true,("token_use","device"),("token_use","device")),LiveDeviceBoundary.Decision.Reject);
        ExpectDevice(Principal(true,("token_use","unknown")),LiveDeviceBoundary.Decision.Reject);
        var sid=Guid.NewGuid().ToString();
        var session=("mystic_session",sid);
        void Expect(System.Security.Claims.ClaimsPrincipal user,bool strict,bool anonymous,LiveAccountBoundary.Decision expected)
        {
            if(LiveAccountBoundary.Decide(user,strict,anonymous)!=expected)throw new Exception("Incorrect live boundary decision");
        }
        var valid=Principal(true,session);
        Expect(valid,true,false,LiveAccountBoundary.Decision.Validate);
        Expect(Principal(true,session,("token_use","account")),true,false,LiveAccountBoundary.Decision.Validate);
        Expect(Principal(false,session),true,false,LiveAccountBoundary.Decision.Reject);
        Expect(Principal(true),true,false,LiveAccountBoundary.Decision.Reject);
        Expect(Principal(true,session,session),true,false,LiveAccountBoundary.Decision.Reject);
        Expect(Principal(true,("mystic_session","invalid")),true,false,LiveAccountBoundary.Decision.Reject);
        Expect(Principal(true,("mystic_session",Guid.Empty.ToString())),true,false,LiveAccountBoundary.Decision.Reject);
        foreach(var kind in new[]{"device","service","unknown"})
            Expect(Principal(true,session,("token_use",kind)),true,false,LiveAccountBoundary.Decision.Reject);
        Expect(Principal(true,session,("token_use","account"),("token_use","account")),true,false,LiveAccountBoundary.Decision.Reject);
        Expect(valid,true,true,LiveAccountBoundary.Decision.Reject);
        Expect(valid,false,true,LiveAccountBoundary.Decision.Skip);
        Expect(Principal(true),false,false,LiveAccountBoundary.Decision.Skip);
        Expect(Principal(true,session,("token_use","device")),false,false,LiveAccountBoundary.Decision.Skip);
        Expect(valid,false,false,LiveAccountBoundary.Decision.Validate);
        foreach(var controller in new[]{typeof(DiagnosticsMcpController),typeof(UiAutomationController)})
            if(!controller.IsDefined(typeof(RequireCurrentAccountAttribute),true))throw new Exception("Sensitive controller missing live account boundary");
        Console.WriteLine("Live session smoke passed (trusted HTTPS origin, status mapping, malformed bearer and network failure)");
    }

    private sealed class TestExecutionAuthority:Models.Commands.SignalR.Clients.IExecutionReservationAuthority
    {
        private readonly System.Collections.Concurrent.ConcurrentDictionary<Guid,byte> consumed=new();
        public bool Available{get;set;}=true;
        public Task<bool> TryConsumeAsync(Guid executionId,CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if(!Available)throw new IOException("Synthetic independent authority unavailable");
            return Task.FromResult(consumed.TryAdd(executionId,0));
        }
    }

    private sealed class ExecutionAuthorityHandler(Guid installation,Guid execution):HttpMessageHandler
    {
        public int Calls{get;private set;}
        public HttpStatusCode? Status{get;set;}
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Calls++;
            if(request.RequestUri?.AbsoluteUri!=$"https://authority.example.invalid/api/v1/execution-authority/installations/{installation:D}/executions/{execution:D}/consume"||
                request.Method!=HttpMethod.Post||request.Content!=null||
                request.Headers.Authorization?.Parameter!="fixture.jwt.signature"||
                request.Headers.CacheControl?.NoStore!=true||
                !request.Headers.TryGetValues("X-Mystic-Execution-Digest",out var values)||
                values.SingleOrDefault()!=new string('A',64))
                throw new Exception("Unexpected execution authority request");
            return Task.FromResult(new HttpResponseMessage(Status??(Calls==1?HttpStatusCode.NoContent:HttpStatusCode.Conflict)));
        }
    }
}
