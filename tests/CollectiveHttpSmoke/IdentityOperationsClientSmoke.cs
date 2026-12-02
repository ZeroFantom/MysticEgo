using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Models.Autorization.Security;
using MysticEgo.Api.Orchestra;

internal static class IdentityOperationsClientSmoke
{
    private sealed class Stub(Func<HttpRequestMessage,HttpResponseMessage> respond):HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
            =>Task.FromResult(respond(request));
    }
    private sealed class Factory(Func<HttpRequestMessage,HttpResponseMessage> reply):IHttpClientFactory
    {
        public HttpClient CreateClient(string name)=>new(new Stub(reply));
    }
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("operations-client-");
        try
        {
            using var key=RSA.Create(2048);
            var path=Path.Combine(dir.FullName,"fixture.pem");
            File.WriteAllText(path,key.ExportPkcs8PrivateKeyPem());
            var id=Guid.NewGuid();
            var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
                ["Node:AuthUrl"]="http://127.0.0.1:5400",["IdentityOperations:WorkloadId"]=id.ToString(),
                ["IdentityOperations:PrivateKeyPath"]=path,["Authorization:Jwt:Issuer"]="fixture-issuer"}).Build();
            void Require(bool ok,string msg){if(!ok)throw new Exception(msg);}
            var payload="{\"mode\":\"diagnostic-pilot\",\"webhookBacklog\":\"1-9\",\"staleWebhookBacklog\":\"none\",\"unreconciledEvidence\":\"10-99\",\"providerHealth\":\"not-configured\",\"workerHealth\":\"not-configured\"}";
            var status=HttpStatusCode.OK;
            var proofs=new HashSet<Guid>();var reads=0;
            HttpResponseMessage Reply(HttpRequestMessage r)
            {
                Require(r.RequestUri!.Host=="127.0.0.1"&&r.RequestUri.Port==5400&&
                    !r.Headers.Contains("Cookie")&&!r.Headers.Contains("Origin"),"Unexpected operations transport");
                if(r.RequestUri.AbsolutePath=="/api/auth/workloads/token")
                {
                    Require(r.Method==HttpMethod.Post&&r.Headers.Authorization is null,"Exchange forwarded credential");
                    var proof=r.Content!.ReadFromJsonAsync<WorkloadProof>().GetAwaiter().GetResult()!;
                    Require(proof.IdentityId==id&&proof.Audience==IdentityOperationsClient.Audience&&
                        proof.Scope==IdentityOperationsClient.Scope&&proofs.Add(proof.Nonce)&&
                        key.VerifyData(WorkloadTrust.SigningInput("fixture-issuer",proof),Convert.FromBase64String(proof.Signature),
                            HashAlgorithmName.SHA256,RSASignaturePadding.Pss),"Invalid dedicated proof");
                    return new(HttpStatusCode.OK){Content=JsonContent.Create(new{accessToken="fixture-service",expiresAt=DateTime.UtcNow.AddMinutes(2)})};
                }
                Require(r.RequestUri.AbsolutePath=="/api/auth/workloads/identity-operations/status"&&r.Method==HttpMethod.Get&&
                    r.Headers.Authorization?.Parameter=="fixture-service"&&r.Content is null,"Unexpected diagnostics read");
                reads++;
                return new(status){Content=new StringContent(payload,System.Text.Encoding.UTF8,"application/json")};
            }
            var client=new IdentityOperationsClient(new Factory(Reply),config);
            Require((await client.ReadAsync(default))?.WebhookBacklog=="1-9"&&await client.ReadAsync(default)!=null&&proofs.Count==2,
                "Valid snapshot or fresh workload proof failed");
            status=HttpStatusCode.Unauthorized;
            Require(await client.ReadAsync(default)==null,"Denied workload received cached status");
            status=HttpStatusCode.OK;
            foreach(var bad in new[]{payload.Replace("1-9","secret"),payload.Replace("not-configured","healthy"),
                payload[..^1]+",\"personId\":\"secret\"}",new string('x',1025),"not-json"})
            {
                var old=payload;payload=bad;
                Require(await client.ReadAsync(default)==null,"Invalid snapshot accepted");
                payload=old;
            }
            Require(reads==8,"Unexpected diagnostics read count");
            config["Node:AuthUrl"]="https://example.invalid";
            var blocked=false;
            try{_ = new IdentityOperationsClient(new Factory(Reply),config);}catch(InvalidOperationException){blocked=true;}
            Require(blocked,"Nonlocal operations target accepted");
            var hours=Enumerable.Range(0,24).Select(i=>new{hourUtc=new DateTime(2026,1,1,0,0,0,DateTimeKind.Utc).AddHours(i).ToString("yyyy-MM-dd'T'HH':00:00Z'",System.Globalization.CultureInfo.InvariantCulture),completed=1,retrying=0,dead=0});
            var codes=new[]{"source-unavailable","stale-observation","reconcile-conflict","invalid-observation","source-timeout","reconcile-failure","obsolete-attempt","lease-expired"};
            var bands=new[]{"under-1s","1-5s","over-5s","unknown"};
            var metrics=JsonSerializer.SerializeToElement(new{mode="diagnostic-pilot",hours,
                errors=codes.Select(code=>new{code,count=0}),durations=bands.Select((band,i)=>new{band,count=i==0?24:0}),
                quarantined="none",workerHealth="observed",freshReplicas="1-9",staleReplicas="none"});
            Require(IdentityMetricsContract.Parse(metrics)?.Hours.Length==24,"Valid metrics contract rejected");
            foreach(var bad in new[]{metrics.GetRawText().Replace("observed","healthy"),
                metrics.GetRawText().Replace("1-9","none"),metrics.GetRawText().Replace("completed\":1","completed\":-1"),
                metrics.GetRawText()[..^1]+",\"personId\":\"secret\"}"})
            {
                using var json=JsonDocument.Parse(bad);
                Require(IdentityMetricsContract.Parse(json.RootElement)==null,"Invalid metrics contract accepted");
            }
            Console.WriteLine("Identity operations client smoke passed (fresh signed proof, fixed local target, strict snapshot, no fallback)");
        }
        finally{try{dir.Delete(true);}catch{}}
    }
}
