using System.Net;
using MysticEgo.Distributed;

internal static class LiveAccountSessionSmoke
{
    private sealed class Handler(HttpStatusCode status,bool fail=false):HttpMessageHandler
    {
        public int Calls {get;private set;}
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Calls++;
            if(request.RequestUri?.AbsoluteUri!="https://auth.example.invalid/api/auth/sessions/validate"||
               request.Method!=HttpMethod.Get||request.Headers.Authorization?.Scheme!="Bearer"||
               request.Headers.Authorization.Parameter!="fixture.jwt.signature"||request.Content!=null)
                throw new Exception("Invalid remote session request");
            if(fail)throw new HttpRequestException("Fixture network unavailable");
            return Task.FromResult(new HttpResponseMessage(status));
        }
    }

    public static async Task Run()
    {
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
        Console.WriteLine("Live session smoke passed (trusted HTTPS origin, status mapping, malformed bearer and network failure)");
    }
}
