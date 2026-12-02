using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MysticEgo.Deployment;

internal static class LocalModelContractSmoke
{
    private sealed class Stub(Func<HttpRequestMessage,HttpResponseMessage> handler):HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct)
        {ct.ThrowIfCancellationRequested();return Task.FromResult(handler(req));}
    }
    private static HttpResponseMessage Reply(object data)=>new(HttpStatusCode.OK){Content=JsonContent.Create(data)};
    private static HttpClient Client(Func<HttpRequestMessage,HttpResponseMessage> handler)
    {
        var c=new HttpClient(new Stub(req=>{
            if(req.RequestUri!.Scheme!="http"||req.RequestUri.Host!="127.0.0.1"||req.RequestUri.Port!=1234||
                req.Headers.Authorization?.Scheme!="Bearer"||req.Headers.Authorization.Parameter!="fixture-token")
                throw new Exception("Model transport mismatch");
            return handler(req);
        }));
        c.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer","fixture-token");
        return c;
    }
    public static async Task Run()
    {
        void Require(bool ok,string name){if(!ok)throw new Exception("LM contract: "+name);}
        string family="qwen/qwen3-1.7b";var catalog=0;var calls=0;
        using var client=Client(req=>{
            if(req.RequestUri!.AbsolutePath=="/api/v1/models")
            {
                catalog++;
                return Reply(new{models=new[]{
                    new{type="llm",key=family,loaded_instances=new object[]{new{id="fixture-active"}}},
                    new{type="llm",key="qwen/qwen3-8b",loaded_instances=Array.Empty<object>()}
                }});
            }
            calls++;
            var body=req.Content!.ReadFromJsonAsync<JsonElement>().GetAwaiter().GetResult();
            Require(body.GetProperty("model").GetString()=="fixture-active","wrong instance identifier");
            if(family.Contains("3.5"))
            {
                Require(req.RequestUri.AbsolutePath=="/api/v1/chat"&&body.GetProperty("store").GetBoolean()==false,"native Qwen3.5 contract");
                return Reply(new{output=new[]{new{type="message",content="MYSTICEGO_OK"}}});
            }
            Require(req.RequestUri.AbsolutePath=="/v1/chat/completions"&&!body.GetProperty("stream").GetBoolean(),"OpenAI compatibility contract");
            return Reply(new{choices=new[]{new{message=new{content="<think>fixture</think>MYSTICEGO_OK"}}}});
        });
        Require((await LocalModelAcceptance.ProbeAsync(client,"orchestra",true,default)).Status=="passed","Qwen3 reply");
        family="qwen/qwen3.5-9b";
        Require((await LocalModelAcceptance.ProbeAsync(client,"orchestra",true,default)).Status=="passed","Qwen3.5 reply");
        Require(catalog==2&&calls==2,"unexpected transport count");
        var unauthorized=0;
        using var denied=Client(req=>{unauthorized++;return new(HttpStatusCode.Unauthorized);});
        Require((await LocalModelAcceptance.ProbeAsync(denied,"agent",true,default)).Status=="authorization-required"&&unauthorized==1,"401 must not fall back");
        using var unloaded=Client(req=>Reply(new{models=new[]{new{type="llm",key="qwen/qwen3-1.7b",loaded_instances=Array.Empty<object>()}}}));
        Require((await LocalModelAcceptance.ProbeAsync(unloaded,"agent",true,default)).Status=="no-loaded-model","unloaded is not ready");
        using var invalid=Client(req=>req.RequestUri!.AbsolutePath=="/api/v1/models"?
            Reply(new{models=new[]{new{type="llm",key="qwen/qwen3-1.7b",loaded_instances=new[]{new{id="fixture-active"}}}}}):
            Reply(new{choices=new[]{new{message=new{content="wrong"}}}}));
        Require((await LocalModelAcceptance.ProbeAsync(invalid,"agent",true,default)).Status=="unexpected-answer","non-control answer accepted");
        using var tool=Client(req=>{
            var body=req.Content!.ReadFromJsonAsync<JsonElement>().GetAwaiter().GetResult();
            Require(body.GetProperty("tools").GetArrayLength()==1,"tool declaration lost");
            return Reply(new{choices=new[]{new{message=new{content="",tool_calls=new[]{new{id="fixture-call",type="function",
                function=new{name="node.status",arguments="{}"}}}}}}});
        });
        var proposed=await LocalModelChat.Respond(tool,"fixture-active","Propose only",[new("user","status")],256,0,
            new[]{new{type="function",function=new{name="node.status",parameters=new{type="object"}}}},default);
        Require(proposed.Tools.GetArrayLength()==1&&proposed.Tools[0].GetProperty("function").GetProperty("name").GetString()=="node.status",
            "model tool proposal not returned");
        // A model tool proposal is data, never execution or authorization.
        Console.WriteLine("PASS: LM Studio contract (bearer, loaded model, Qwen3/Qwen3.5, 401, tool proposal; synthetic transport)");
    }
}
