using System.Net;
using Models.Autorization.Services;

internal static class CreatorOAuthSmoke
{
    private sealed class Fixture(string tokenUrl,string profileUrl,string token,string profile):HttpMessageHandler
    {
        public int Calls{get;private set;}
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage r,CancellationToken ct)
        {
            var first=Calls++==0;
            if(r.RequestUri?.AbsoluteUri!=(first?tokenUrl:profileUrl)||r.Method!=(first?HttpMethod.Post:HttpMethod.Get))
                throw new Exception("Unexpected creator OAuth endpoint");
            if(first&&!(await r.Content!.ReadAsStringAsync(ct)).Contains("code_verifier="))throw new Exception("Missing verifier");
            if(!first&&r.Headers.Authorization?.Parameter!="fixture-token")throw new Exception("Missing provider credential");
            return new(HttpStatusCode.OK){Content=new StringContent(first?token:profile)};
        }
    }
    public static async Task Run()
    {
        async Task<ExternalIdentityKey?> Test(string provider,string client,string tokenUrl,string profileUrl,string scope,string profile)
        {
            var token=System.Text.Json.JsonSerializer.Serialize(new{access_token="fixture-token",token_type="Bearer",scope});
            using var exchange=new PersonalOAuthExchange(new Fixture(tokenUrl,profileUrl,token,profile));
            var redirect=new Uri("https://example.invalid/api/auth/external/"+provider+"/callback");
            var auth=PersonalOAuthExchange.AuthorizationUri(provider,client,redirect,new OAuthLinkStart("state","challenge","nonce"));
            if(auth is null||!auth.Query.Contains("code_challenge_method=S256"))throw new Exception("Creator OAuth URL");
            return await exchange.Exchange(new OAuthProviderClaim(provider,client,redirect,"verifier","nonce"),"secret","code",default);
        }
        const string d="123456789012345678",t="abcdefghijk1234567890",y="1234567890-fixture.apps.googleusercontent.com";
        const string dt="https://discord.com/api/v10/oauth2/token",dp="https://discord.com/api/v10/users/@me";
        const string yt="https://oauth2.googleapis.com/token",yp="https://www.googleapis.com/youtube/v3/channels?part=id&mine=true&maxResults=2";
        const string tt="https://id.twitch.tv/oauth2/token",tp="https://id.twitch.tv/oauth2/validate";
        const string ys="https://www.googleapis.com/auth/youtube.readonly";
        const string channel="UCabcdefghijklmnopqrstuv";
        if((await Test("discord",d,dt,dp,"identify","{\"id\":\"123456789012345678\"}"))?.Subject!=d)throw new Exception("Discord proof failed");
        if(await Test("discord",d,dt,dp,"identify email","{\"id\":\"123456789012345678\"}") is not null)throw new Exception("Excessive Discord scopes accepted");
        if((await Test("youtube",y,yt,yp,ys,"{\"items\":[{\"id\":\""+channel+"\"}]}"))?.Subject!=channel)throw new Exception("YouTube proof failed");
        if(await Test("youtube",y,yt,yp,ys,"{\"items\":[{\"id\":\""+channel+"\"}],\"nextPageToken\":\"next\"}") is not null)throw new Exception("Ambiguous YouTube channel accepted");
        string Twitch(string client)=>System.Text.Json.JsonSerializer.Serialize(new{client_id=client,user_id="42",expires_in=60,scopes=new[]{"openid"}});
        if((await Test("twitch",t,tt,tp,"openid",Twitch(t)))?.Subject!="42")throw new Exception("Twitch proof failed");
        if(await Test("twitch",t,tt,tp,"openid",Twitch("wrong")) is not null)throw new Exception("Wrong Twitch client accepted");
        Console.WriteLine("Creator OAuth provider proof checks passed");
    }
}
