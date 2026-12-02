using System.Net;
using System.Net.Http.Headers;
using MysticEgo.Deployment;

internal static class LocalModelAcceptance
{
    internal sealed record Result(string Status,string Family,bool AuthConfigured);

    // Explicit, read-only capability probe. No daemon startup, install, load, token creation or tool execution.
    internal static async Task<Result> ProbeAsync(HttpClient client,string role,bool authenticated,CancellationToken ct)
    {
        if(role is not ("orchestra" or "global" or "local" or "agent" or "audit"))
            return new("invalid-role","unknown",authenticated);
        try
        {
            var active=await LocalModels.Ready(client,role,null,ct);
            if(active is null)return new("no-loaded-model","unknown",authenticated);
            var family=active.Key.Contains("qwen3.5",StringComparison.OrdinalIgnoreCase)?"qwen3.5":
                active.Key.Contains("qwen3",StringComparison.OrdinalIgnoreCase)?"qwen3":"other";
            var reply=await LocalModelChat.Respond(client,active.Id,
                "This is a synthetic health check. Reply exactly MYSTICEGO_OK. Do not call tools. /no_think",
                [new("user","MYSTICEGO_OK")],256,0,null,ct,active.Key);
            return new(reply.Text.Trim()=="MYSTICEGO_OK"&&reply.Tools.ValueKind==System.Text.Json.JsonValueKind.Undefined?
                "passed":"unexpected-answer",family,authenticated);
        }
        catch(HttpRequestException e) when(e.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {return new("authorization-required","unknown",authenticated);}
        catch(HttpRequestException){return new("unavailable","unknown",authenticated);}
        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
        catch(Exception){return new("invalid-or-failed-response","unknown",authenticated);}
    }

    internal static async Task<int> RunAsync(string role)
    {
        var token=Environment.GetEnvironmentVariable("MYSTICEGO_LMSTUDIO_TOKEN");
        var authenticated=!string.IsNullOrWhiteSpace(token);
        if(authenticated&&(token!.Length>4096||token.Any(c=>c<33||c>126)))
        {
            Console.WriteLine("LM Studio: invalid-token-format");
            return 2;
        }
        using var client=new HttpClient(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false,UseCookies=false});
        client.Timeout=Timeout.InfiniteTimeSpan;
        if(authenticated)client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",token);
        using var deadline=new CancellationTokenSource(TimeSpan.FromMinutes(2));
        try
        {
            var result=await ProbeAsync(client,role,authenticated,deadline.Token);
            Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(result,new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web)));
            return result.Status=="passed"?0:2;
        }
        catch(OperationCanceledException){Console.WriteLine("LM Studio: timeout");return 2;}
        catch(Exception){Console.WriteLine("LM Studio: check-failed");return 2;}
    }
}
