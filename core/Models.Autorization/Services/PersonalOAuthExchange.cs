using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.IdentityModel.Tokens;

namespace Models.Autorization.Services;

/// <summary>Linking only. Fixed provider endpoints, no access/refresh token persistence, no repository scopes.</summary>
public sealed class PersonalOAuthExchange : IDisposable
{
    private readonly HttpClient http;
    public PersonalOAuthExchange():this(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){}
    public PersonalOAuthExchange(HttpMessageHandler handler)=>http=new(handler){Timeout=TimeSpan.FromSeconds(15),MaxResponseContentBufferSize=65536};
    public static Uri? AuthorizationUri(string provider,string clientId,Uri redirect,OAuthLinkStart start)
    {
        if(provider is not ("google" or "github" or "twitch" or "youtube" or "discord")||!ExternalOAuthFlows.ValidClient(provider,clientId)||!redirect.IsAbsoluteUri||redirect.Scheme!="https"||redirect.UserInfo.Length!=0||redirect.Fragment.Length!=0)return null;
        var fields=new Dictionary<string,string>{{"client_id",clientId},{"redirect_uri",redirect.AbsoluteUri},{"state",start.State},{"code_challenge",start.Challenge},{"code_challenge_method","S256"},{"response_type","code"},{"scope",provider switch {"google"=>"openid","github"=>"read:user","twitch"=>"openid","discord"=>"identify",_=>"https://www.googleapis.com/auth/youtube.readonly"}}};
        if(provider=="google"){fields["nonce"]=start.Nonce;fields["prompt"]="select_account";}
        else if(provider=="twitch"){fields["nonce"]=start.Nonce;fields["force_verify"]="true";}
        else if(provider=="discord")fields["prompt"]="consent";
        else {fields["prompt"]="select_account";if(provider=="youtube"){fields["access_type"]="online";fields["include_granted_scopes"]="false";}}
        var endpoint=provider switch {"google" or "youtube"=>"https://accounts.google.com/o/oauth2/v2/auth","twitch"=>"https://id.twitch.tv/oauth2/authorize","discord"=>"https://discord.com/oauth2/authorize",_=>"https://github.com/login/oauth/authorize"};
        return new(endpoint+"?"+string.Join("&",fields.Select(p=>Uri.EscapeDataString(p.Key)+"="+Uri.EscapeDataString(p.Value))));
    }
    public async Task<ExternalIdentityKey?> Exchange(OAuthProviderClaim claim,string secret,string code,CancellationToken ct)
    {
        if(claim.Provider is not ("google" or "github" or "twitch" or "youtube" or "discord")||!ExternalOAuthFlows.ValidClient(claim.Provider,claim.ClientId)||string.IsNullOrWhiteSpace(secret)||secret.Length>1024||secret.Any(char.IsControl)||string.IsNullOrWhiteSpace(code)||code.Length>4096||code.Any(char.IsControl))return null;
        using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            var google=claim.Provider=="google";
            using var request=new HttpRequestMessage(HttpMethod.Post,claim.Provider switch {"google" or "youtube"=>"https://oauth2.googleapis.com/token","twitch"=>"https://id.twitch.tv/oauth2/token","discord"=>"https://discord.com/api/v10/oauth2/token",_=>"https://github.com/login/oauth/access_token"});
            request.Headers.Accept.Add(new("application/json"));
            request.Content=new FormUrlEncodedContent(new Dictionary<string,string>{{"client_id",claim.ClientId},{"client_secret",secret},{"redirect_uri",claim.RedirectUri.AbsoluteUri},{"code",code},{"code_verifier",claim.Verifier},{"grant_type","authorization_code"}});
            using var response=await http.SendAsync(request,deadline.Token);
            if(!response.IsSuccessStatusCode)return null;
            using var json=JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(deadline.Token));
            var body=json.RootElement;
            if(!TelegramIdentityProof.UniqueObject(body)||body.TryGetProperty("error",out _))return null;
            if(google)
            {
                if(TelegramIdentityProof.Text(body,"id_token") is not {Length:>0 and <=16384} token)return null;
                using var keys=await http.GetAsync("https://www.googleapis.com/oauth2/v3/certs",deadline.Token);
                if(!keys.IsSuccessStatusCode)return null;
                var jwks=await keys.Content.ReadAsStringAsync(deadline.Token);
                using var parsed=JsonDocument.Parse(jwks);
                if(!TelegramIdentityProof.UniqueObject(parsed.RootElement)||!parsed.RootElement.TryGetProperty("keys",out var rows)||rows.ValueKind!=JsonValueKind.Array||rows.GetArrayLength() is 0 or >32||rows.EnumerateArray().Any(k=>!TelegramIdentityProof.UniqueObject(k)))return null;
                var signing=new JsonWebKeySet(jwks).Keys.Where(k=>k.Kty=="RSA"&&(string.IsNullOrEmpty(k.Use)||k.Use=="sig")&&(string.IsNullOrEmpty(k.Alg)||k.Alg=="RS256")&&!string.IsNullOrEmpty(k.Kid)&&!string.IsNullOrEmpty(k.N)&&!string.IsNullOrEmpty(k.E)&&string.IsNullOrEmpty(k.D)).ToArray();
                if(signing.Length==0||signing.Select(k=>k.Kid).Distinct(StringComparer.Ordinal).Count()!=signing.Length)return null;
                return TelegramIdentityProof.VerifyOidc("google",token,claim.ClientId,claim.Nonce,signing);
            }
            if(TelegramIdentityProof.Text(body,"access_token") is not {Length:>0 and <=1024} access||access.Any(char.IsControl)||!string.Equals(TelegramIdentityProof.Text(body,"token_type"),"bearer",StringComparison.OrdinalIgnoreCase))return null;
            if(claim.Provider=="twitch")return await TwitchIdentity(claim,access,deadline.Token);
            if(claim.Provider=="youtube"||claim.Provider=="discord")return await CreatorIdentity(claim,body,access,deadline.Token);
            // Refuse an OAuth grant wider than public profile/read:user; never use a repo token.
            var scopes=(TelegramIdentityProof.Text(body,"scope")??"").Split(',',StringSplitOptions.TrimEntries|StringSplitOptions.RemoveEmptyEntries);
            if(scopes.Any(s=>s!="read:user"))return null;
            using var profile=new HttpRequestMessage(HttpMethod.Get,"https://api.github.com/user");
            profile.Headers.Authorization=new AuthenticationHeaderValue("Bearer",access);
            profile.Headers.UserAgent.ParseAdd("MysticEgo/1.0");
            profile.Headers.Accept.Add(new("application/vnd.github+json"));
            using var result=await http.SendAsync(profile,deadline.Token);
            if(!result.IsSuccessStatusCode)return null;
            using var user=JsonDocument.Parse(await result.Content.ReadAsByteArrayAsync(deadline.Token));
            if(!TelegramIdentityProof.UniqueObject(user.RootElement)||!user.RootElement.TryGetProperty("id",out var id)||!id.TryGetUInt64(out var number)||number==0)return null;
            return new("github",ExternalOAuthFlows.Realm("github",claim.ClientId),number.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }
        catch(Exception e) when(e is HttpRequestException or JsonException or ArgumentException or InvalidOperationException or SecurityTokenException or FormatException||e is OperationCanceledException&&!ct.IsCancellationRequested){return null;}
    }
    private async Task<ExternalIdentityKey?> TwitchIdentity(OAuthProviderClaim claim,string access,CancellationToken ct)
    {
        using var req=new HttpRequestMessage(HttpMethod.Get,"https://id.twitch.tv/oauth2/validate");
        req.Headers.Authorization=new AuthenticationHeaderValue("OAuth",access);
        using var result=await http.SendAsync(req,ct);
        if(!result.IsSuccessStatusCode)return null;
        using var json=JsonDocument.Parse(await result.Content.ReadAsByteArrayAsync(ct));
        var body=json.RootElement;
        if(!TelegramIdentityProof.UniqueObject(body)||TelegramIdentityProof.Text(body,"client_id")!=claim.ClientId||
            TelegramIdentityProof.Text(body,"user_id") is not {Length:>0 and <=20} id||
            !TelegramIdentityProof.PositiveId(id)||!body.TryGetProperty("expires_in",out var expiry)||
            expiry.ValueKind!=JsonValueKind.Number||!expiry.TryGetInt32(out var seconds)||seconds<=0||
            !body.TryGetProperty("scopes",out var scopes)||scopes.ValueKind!=JsonValueKind.Array||
            scopes.EnumerateArray().Any(x=>x.ValueKind!=JsonValueKind.String||x.GetString()!="openid"))return null;
        return new("twitch",ExternalOAuthFlows.Realm("twitch",claim.ClientId),id);
    }
    private async Task<ExternalIdentityKey?> CreatorIdentity(OAuthProviderClaim claim,JsonElement token,string access,CancellationToken ct)
    {
        var discord=claim.Provider=="discord";
        var required=discord?"identify":"https://www.googleapis.com/auth/youtube.readonly";
        var scopes=(TelegramIdentityProof.Text(token,"scope")??"").Split(' ',StringSplitOptions.RemoveEmptyEntries);
        if(scopes.Length!=1||scopes[0]!=required)return null;
        using var request=new HttpRequestMessage(HttpMethod.Get,discord?
            "https://discord.com/api/v10/users/@me":"https://www.googleapis.com/youtube/v3/channels?part=id&mine=true&maxResults=2");
        request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",access);
        using var response=await http.SendAsync(request,ct);
        if(!response.IsSuccessStatusCode)return null;
        using var json=JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
        var body=json.RootElement;
        if(!TelegramIdentityProof.UniqueObject(body))return null;
        string? id;
        if(discord){
            id=TelegramIdentityProof.Text(body,"id");
            if(!TelegramIdentityProof.PositiveId(id))return null;
        }else{
            if(body.TryGetProperty("nextPageToken",out _)||!body.TryGetProperty("items",out var rows)||rows.ValueKind!=JsonValueKind.Array||
               rows.GetArrayLength()!=1||!TelegramIdentityProof.UniqueObject(rows[0]))return null;
            id=TelegramIdentityProof.Text(rows[0],"id");
            if(id is not {Length:24}||!id.StartsWith("UC",StringComparison.Ordinal)||!id.All(c=>char.IsAsciiLetterOrDigit(c)||c is '-' or '_'))return null;
        }
        return new(claim.Provider,ExternalOAuthFlows.Realm(claim.Provider,claim.ClientId),id!);
    }
    public void Dispose()=>http.Dispose();
}
