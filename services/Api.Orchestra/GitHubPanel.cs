using System.Net.Http.Headers;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MysticEgo.Distributed;
using System.Net;

namespace MysticEgo.Api.Orchestra;

public sealed class GitHubRateLimited(bool authenticated, DateTimeOffset retryAt)
    : HttpRequestException("GitHub API rate limit", null, (HttpStatusCode)429)
{
    public bool Authenticated { get; } = authenticated;
    public DateTimeOffset RetryAt { get; } = retryAt;
}

/// <summary>
/// Retrieves repository metadata with the configured server credentials and caches responses.
/// </summary>
public sealed class GitHubPanel(IHttpClientFactory clients, IConfiguration config, NodeState state)
{
    public const string Repository = "ZeroFantom/MysticEgo";
    private readonly SemaphoreSlim gate=new(1,1);
    private readonly Dictionary<string,(DateTimeOffset Until,JsonArray Data)> cache=new();
    private readonly Dictionary<bool,DateTimeOffset> rateCooldown=new();
    private readonly Dictionary<string,(DateTimeOffset Until,object Data)> branchDetails=new();

    private string lastPublication = "";
    private readonly GitHubAppReadCredential appCredential=new(clients,config);

    /// <summary>Refresh metadata after a verified publication. Repeated deliveries reuse the cache.</summary>
    public async Task NotifyPublication(string tag, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            if (lastPublication == tag) return;
            lastPublication = tag;
            cache.Remove("releases");
        }
        finally { gate.Release(); }
    }

    private string TokenFile => Path.Combine(Path.GetDirectoryName(Path.GetFullPath(state.Options.DataPath))!, "github-read-token");
    private string? EnvironmentToken => config["PanelGitHub:Token"];

    private string? Token() => File.Exists(TokenFile) ? File.ReadAllText(TokenFile).Trim() : EnvironmentToken;

    private async Task<string?> ReadToken(CancellationToken ct) => appCredential.Configured ? await appCredential.Token(ct) : Token();

    public object Connection() => new {
        connected = appCredential.Configured || !string.IsNullOrWhiteSpace(Token()),
        source = appCredential.Configured ? "github-app-configured" : File.Exists(TokenFile) ? "panel" : string.IsNullOrWhiteSpace(EnvironmentToken) ? "none" : "environment"
    };

    public async Task Connect(string token, CancellationToken ct)
    {
        token = token.Trim();
        if (!System.Text.RegularExpressions.Regex.IsMatch(token, @"^[A-Za-z0-9_]{20,300}$"))
            throw new ArgumentException("Укажите действующий токен GitHub с доступом Contents: Read.");
        await gate.WaitAsync(ct);
        try
        {
            await Fetch("branches", token, ct);
            await Fetch("releases", token, ct);
            var temporary = TokenFile + "." + Guid.NewGuid().ToString("N");
            try
            {
                var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
                if (!OperatingSystem.IsWindows())
                    options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
                await using (var writer = new StreamWriter(new FileStream(temporary, options)))
                    await writer.WriteAsync(token.AsMemory(), ct);
                File.Move(temporary, TokenFile, overwrite:true);
                cache.Clear(); branchDetails.Clear(); rateCooldown.Clear();
            }
            finally { File.Delete(temporary); }
        }
        finally { gate.Release(); }
    }

    public async Task Disconnect(CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try { File.Delete(TokenFile); cache.Clear(); branchDetails.Clear(); rateCooldown.Clear(); }
        finally { gate.Release(); }
    }

    private async Task<JsonArray> Fetch(string kind, string? token, CancellationToken ct)
        => await FetchJson(kind+"?per_page=100",token,ct) as JsonArray ?? throw new InvalidDataException("Unexpected GitHub response");

    private async Task<JsonNode> FetchJson(string relativePath, string? token, CancellationToken ct)
    {
        using var client = clients.CreateClient("panel-github");
        using var request = new HttpRequestMessage(HttpMethod.Get, $"https://api.github.com/repos/{Repository}/{relativePath}");
        if (!string.IsNullOrWhiteSpace(token))
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await client.SendAsync(request, ct);
        if(response.StatusCode==(HttpStatusCode)429||response.StatusCode==HttpStatusCode.Forbidden)
        {
            var now=DateTimeOffset.UtcNow;
            string? Header(string name)=>response.Headers.TryGetValues(name,out var values)?values.FirstOrDefault():null;
            var primary=Header("X-RateLimit-Remaining")=="0";
            if(primary||response.StatusCode==(HttpStatusCode)429||response.Headers.RetryAfter is not null)
            {
                var until=now.AddMinutes(primary?60:1);
                if(primary&&long.TryParse(Header("X-RateLimit-Reset"),out var reset)&&reset>now.ToUnixTimeSeconds()&&reset<=now.AddDays(1).ToUnixTimeSeconds())
                    until=DateTimeOffset.FromUnixTimeSeconds(reset).AddSeconds(5);
                if(response.Headers.RetryAfter?.Date is {} date&&date>until)until=date;
                if(response.Headers.RetryAfter?.Delta is {} delta&&now+delta>until)until=now+delta;
                var authenticated = !string.IsNullOrWhiteSpace(token);
                rateCooldown[authenticated]=until;
                throw new GitHubRateLimited(authenticated, until);
            }
        }
        response.EnsureSuccessStatusCode();
        return JsonNode.Parse(await response.Content.ReadAsStringAsync(ct))
            ?? throw new InvalidDataException("Unexpected GitHub response");
    }

    public async Task<JsonArray> List(string kind, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            if (cache.TryGetValue(kind,out var saved) && saved.Until > DateTimeOffset.UtcNow) return saved.Data;
            var token=await ReadToken(ct);
            var authenticated=!string.IsNullOrWhiteSpace(token);
            if(rateCooldown.TryGetValue(authenticated,out var until)&&until>DateTimeOffset.UtcNow)
                throw new GitHubRateLimited(authenticated, until);
            var data = await Fetch(kind, token, ct);
            cache[kind] = (DateTimeOffset.UtcNow.AddMinutes(authenticated?5:10), data);
            return data;
        }
        finally { gate.Release(); }
    }

    public sealed record Release(string Tag, string Name, string PublishedAt, string Url,
        bool Prerelease, string Notes, bool Installable);

    public async Task<Release[]> Releases(CancellationToken ct)
    {
        return (await List("releases",ct)).OfType<JsonObject>()
            .Where(r=>r["draft"]?.GetValue<bool>()==false && r["published_at"]!=null &&
                DateTimeOffset.TryParse(r["published_at"]?.ToString(),out _))
            .OrderByDescending(r=>DateTimeOffset.Parse(r["published_at"]!.ToString()))
            .Take(20)
            .Select(r=>
            {
                var tag=r["tag_name"]?.ToString()??"";
                var notes=r["body"]?.ToString()??"";
                return new Release(tag,r["name"]?.ToString()??tag,r["published_at"]!.ToString(),
                    $"https://github.com/{Repository}/releases/tag/{Uri.EscapeDataString(tag)}",
                    r["prerelease"]?.GetValue<bool>()==true,notes[..Math.Min(notes.Length,4000)],
                    r["assets"] is JsonArray assets && assets.OfType<JsonObject>().Any(a=>
                        a["name"]?.ToString()=="MysticEgo-Orchestra-linux-x64.zip" &&
                        a["state"]?.ToString()=="uploaded" &&
                        System.Text.RegularExpressions.Regex.IsMatch(a["digest"]?.ToString()??"", @"^sha256:[a-f0-9]{64}$")));
            }).ToArray();
    }

    public async Task<object?> Latest(CancellationToken ct)
    {
        var latest=(await Releases(ct)).FirstOrDefault();
        return latest is null?null:new {latest.Tag,latest.PublishedAt,latest.Url,latest.Prerelease};
    }

    public sealed record DesktopDownload(string Tag, string Url, string FileName, string Format);

    public async Task<Dictionary<string, DesktopDownload>> DesktopDownloads(bool cloudDesk, CancellationToken ct)
        => SelectDesktopDownloads(await List("releases", ct), cloudDesk);

    public static Dictionary<string, DesktopDownload> SelectDesktopDownloads(JsonArray data, bool cloudDesk)
    {
        var downloads = new Dictionary<string, DesktopDownload>();
        var products = cloudDesk
            ? new[] { ("cloud", "CloudDesk") }
            : new[] { ("audit", "AuditDesktop"), ("agent", "AgentDesktop"), ("local", "LocalDesktop") };
        var releases = data.OfType<JsonObject>()
            .Where(release => release["draft"]?.GetValue<bool>() == false)
            .Select(release => (Release: release, Published: DateTimeOffset.TryParse(release["published_at"]?.ToString(), out var published)
                ? published : DateTimeOffset.MinValue))
            .Where(item => item.Published != DateTimeOffset.MinValue)
            .OrderByDescending(item => item.Published);
        foreach (var (release, _) in releases)
        {
            var tag = release["tag_name"]?.ToString();
            if (string.IsNullOrWhiteSpace(tag) || release["assets"] is not JsonArray assets) continue;
            void Add(string key, string name, string format)
            {
                if (downloads.ContainsKey(key) || !assets.OfType<JsonObject>().Any(asset =>
                    asset["name"]?.ToString() == name && asset["state"]?.ToString() == "uploaded")) return;
                downloads.Add(key, new DesktopDownload(tag,
                    $"https://github.com/{Repository}/releases/download/{Uri.EscapeDataString(tag)}/{name}", name, format));
            }
            foreach (var (platform, suffix, extension) in new[] { ("windows", "win-x64", "exe"), ("linux", "linux-x64", "run") })
            {
                foreach (var (key, product) in products)
                    Add($"{key}-{platform}", $"MysticEgo-{product}-{suffix}.{extension}", extension);
                Add(platform, $"MysticEgo-{(cloudDesk ? "CloudDesk" : "Desktop")}-{suffix}.zip", "zip");
            }
            if (!cloudDesk && !downloads.ContainsKey("android") && assets.OfType<JsonObject>().Any(a =>
                a["name"]?.ToString()=="MysticEgo-Mobile-Android.apk" && a["state"]?.ToString()=="uploaded" &&
                System.Text.RegularExpressions.Regex.IsMatch(a["digest"]?.ToString()??"", @"^sha256:[a-f0-9]{64}$")))
                Add("android","MysticEgo-Mobile-Android.apk","apk");
            if (downloads.Count == products.Length * 2 + 2 + (cloudDesk ? 0 : 1)) break;
        }
        return downloads;
    }

    // One explicit selection, at most two GitHub calls; never fan out for all branches.
    public async Task<object> BranchDetail(string sha, CancellationToken ct)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(sha, @"\A[a-f0-9]{40}\z"))
            throw new ArgumentException("Invalid branch SHA.");
        var branches = await List("branches",ct);
        if(!branches.OfType<JsonObject>().Any(b=>b["commit"]?["sha"]?.ToString()==sha))
            throw new ArgumentException("Branch head is no longer in the repository list.");
        await gate.WaitAsync(ct);
        try
        {
            if(branchDetails.TryGetValue(sha,out var saved)&&saved.Until>DateTimeOffset.UtcNow)return saved.Data;
            var token=await ReadToken(ct);
            var authenticated=!string.IsNullOrWhiteSpace(token);
            if(rateCooldown.TryGetValue(authenticated,out var until)&&until>DateTimeOffset.UtcNow)
                throw new GitHubRateLimited(authenticated,until);
            var commit=await FetchJson("commits/"+sha,token,ct);
            var comparison=await FetchJson("compare/main..."+sha+"?per_page=1",token,ct);
            var detail=DescribeBranch(commit,comparison,sha);
            foreach(var expired in branchDetails.Where(x=>x.Value.Until<=DateTimeOffset.UtcNow).Select(x=>x.Key).ToArray())branchDetails.Remove(expired);
            if(branchDetails.Count>=100)branchDetails.Remove(branchDetails.MinBy(x=>x.Value.Until).Key);
            branchDetails[sha]=(DateTimeOffset.UtcNow.AddMinutes(authenticated?5:10),detail);
            return detail;
        }
        finally {gate.Release();}
    }

    public static object DescribeBranch(JsonNode commit,JsonNode comparison,string sha)
    {
        static int? Count(JsonNode? n)=>n is JsonValue v&&v.TryGetValue<int>(out var i)&&i>=0?i:null;
        var message=commit["commit"]?["message"]?.ToString()??"";
        var files=comparison["files"] as JsonArray;
        var fileRows=files?.OfType<JsonObject>().ToArray()??Array.Empty<JsonObject>();
        // GitHub compare exposes at most 300 changed files. A partial list is not a total.
        var truncated=files is not null&&files.Count>=300;
        var additions=fileRows.Select(f=>Count(f["additions"])).ToArray();
        var deletions=fileRows.Select(f=>Count(f["deletions"])).ToArray();
        return new {
            sha, message=message[..Math.Min(message.Length,2000)],
            author=commit["commit"]?["author"]?["name"]?.ToString(),
            committedAt=commit["commit"]?["committer"]?["date"]?.ToString(),
            baseSha=comparison["base_commit"]?["sha"]?.ToString(),
            status=comparison["status"]?.ToString(),
            ahead=Count(comparison["ahead_by"]),behind=Count(comparison["behind_by"]),
            commits=Count(comparison["total_commits"]),
            changedFiles=files is null?(int?)null:files.Count, filesTruncated=truncated,
            additions=files is null||additions.Any(x=>x is null)?(long?)null:additions.Sum(x=>(long)x!.Value),
            deletions=files is null||deletions.Any(x=>x is null)?(long?)null:deletions.Sum(x=>(long)x!.Value),
            modules=fileRows.Select(f=>f["filename"]?.ToString()).Where(f=>!string.IsNullOrWhiteSpace(f)).Select(f=>f!.Split('/')[0]).Distinct().OrderBy(f=>f).Take(30).ToArray(),
            fetchedAt=DateTimeOffset.UtcNow
        };
    }

    public async Task<object> Branches(CancellationToken ct)
    {
        var data=await List("branches",ct);
        return new {truncated=data.Count==100,branches=data.OfType<JsonObject>().Select(b=>new
        {
            name=b["name"]?.ToString(), sha=b["commit"]?["sha"]?.ToString(), isProtected=b["protected"]?.GetValue<bool>()==true
        }).ToArray()};
    }
}

[ApiController]
public sealed class GitHubPanelController(GitHubPanel github,DevelopmentTeam team) : ControllerBase
{
    [HttpGet("api/v1/managed/project-github"), Authorize(Policy="operator")]
    [ResponseCache(NoStore=true, Location=ResponseCacheLocation.None)]
    public IActionResult Connection()
    {
        if (!team.IsOwner(User)) return Forbid();
        try { return Ok(github.Connection()); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        { return StatusCode(503, new {error="Orchestra не может прочитать настройки GitHub."}); }
    }

    [HttpPost("api/v1/managed/project-github"), Authorize(Policy="operator"), RequestSizeLimit(4096)]
    public async Task<IActionResult> Connect(ConnectInput input, CancellationToken ct)
    {
        if (!team.IsOwner(User)) return Forbid();
        try { await github.Connect(input.Token,ct); return Ok(github.Connection()); }
        catch (ArgumentException e) { return BadRequest(new {error=e.Message}); }
        catch (HttpRequestException e) when (e.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.NotFound)
        { return BadRequest(new {error="Токен не даёт доступ к веткам и релизам ZeroFantom/MysticEgo. Проверьте Contents: Read."}); }
        catch (Exception e) when (Unavailable(e,ct))
        { return StatusCode(503,new {error="Не удалось проверить GitHub или сохранить настройки."}); }
    }

    [HttpDelete("api/v1/managed/project-github"), Authorize(Policy="operator")]
    public async Task<IActionResult> Disconnect(CancellationToken ct)
    {
        if (!team.IsOwner(User)) return Forbid();
        try { await github.Disconnect(ct); return Ok(github.Connection()); }
        catch (Exception e) when (Unavailable(e,ct))
        { return StatusCode(503,new {error="Не удалось удалить настройки GitHub."}); }
    }

    private static bool Unavailable(Exception e, CancellationToken ct) =>
        e is HttpRequestException or IOException or UnauthorizedAccessException or System.Text.Json.JsonException ||
        e is OperationCanceledException && !ct.IsCancellationRequested;

    private IActionResult RateLimit(GitHubRateLimited limited)
    {
        var scope = limited.Authenticated ? "подключённого токена" : "анонимных запросов";
        Response.Headers.RetryAfter = Math.Max(1, (int)Math.Ceiling((limited.RetryAt - DateTimeOffset.UtcNow).TotalSeconds))
            .ToString(System.Globalization.CultureInfo.InvariantCulture);
        return StatusCode(429, new
        {
            error = $"Исчерпан лимит GitHub для {scope}. Следующая попытка после {limited.RetryAt.UtcDateTime:HH:mm} UTC.",
            code = "github_rate_limited", authenticated = limited.Authenticated, retryAt = limited.RetryAt
        });
    }

    public sealed record ConnectInput(string Token);

    [AllowAnonymous,HttpGet("api/v1/public/project-release"), ResponseCache(NoStore=true, Location=ResponseCacheLocation.None)]
    public async Task<IActionResult> Latest(CancellationToken ct)
    {
        Response.Headers.AccessControlAllowOrigin="*";
        try{return Ok(new {latest=await github.Latest(ct)});}
        catch (GitHubRateLimited limited) { return RateLimit(limited); }
        catch(Exception e) when(Unavailable(e,ct))
        {return StatusCode(503,new {error="GitHub недоступен."});}
    }

    [AllowAnonymous, HttpGet("api/v1/public/desktop-downloads")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> PublicDesktops(CancellationToken ct)
    {
        try { return Ok(await github.DesktopDownloads(false, ct)); }
        catch (GitHubRateLimited limited) { return RateLimit(limited); }
        catch (Exception e) when (Unavailable(e, ct))
        { return StatusCode(503, new { error = "Не удалось загрузить ссылки GitHub." }); }
    }

    [HttpGet("api/v1/managed/clouddesk-downloads"), Authorize(Policy = "operator")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> CloudDeskDownloads(CancellationToken ct)
    {
        if (!team.IsOwner(User) && !await team.IsMember(User, ct)) return Forbid();
        try { return Ok(await github.DesktopDownloads(true, ct)); }
        catch (GitHubRateLimited limited) { return RateLimit(limited); }
        catch (Exception e) when (Unavailable(e, ct))
        { return StatusCode(503, new { error = "Не удалось загрузить ссылки GitHub." }); }
    }

    [HttpGet("api/v1/managed/project-releases"),Authorize(Policy="operator")]
    public async Task<IActionResult> Releases(CancellationToken ct)
    {
        var owner=team.IsOwner(User);
        if(!owner&&!await team.IsMember(User,ct))return Forbid();
        try{return Ok(new {releases=await github.Releases(ct),canUpdate=owner});}
        catch (GitHubRateLimited limited) { return RateLimit(limited); }
        catch(Exception e) when(Unavailable(e,ct))
        {return StatusCode(503,new {error="Не удалось получить релизы GitHub."});}
    }

    [HttpGet("api/v1/managed/project-branch-detail"),Authorize(Policy="operator")]
    [ResponseCache(NoStore=true, Location=ResponseCacheLocation.None)]
    public async Task<IActionResult> BranchDetail([FromQuery]string sha,CancellationToken ct)
    {
        if(!team.IsOwner(User)&&!await team.IsMember(User,ct))return Forbid();
        try{return Ok(await github.BranchDetail(sha,ct));}
        catch(ArgumentException){return BadRequest(new {error="Ветка изменилась или отсутствует в списке. Обновите данные."});}
        catch(GitHubRateLimited limited){return RateLimit(limited);}
        catch(Exception e) when(Unavailable(e,ct)){return StatusCode(503,new {error="Не удалось получить подробности ветки GitHub."});}
    }

    [HttpGet("api/v1/managed/project-branches"),Authorize(Policy="operator")]
    public async Task<IActionResult> Branches(CancellationToken ct)
    {
        if(!team.IsOwner(User)&&!await team.IsMember(User,ct))return Forbid();
        try{return Ok(await github.Branches(ct));}
        catch (GitHubRateLimited limited) { return RateLimit(limited); }
        catch(Exception e) when(Unavailable(e,ct))
        {return StatusCode(503,new {error="Не удалось получить ветки GitHub."});}
    }
}

