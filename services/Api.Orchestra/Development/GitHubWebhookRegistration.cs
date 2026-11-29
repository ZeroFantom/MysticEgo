using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace MysticEgo.Api.Orchestra.Development;

/// <summary>Opt-in idempotent registration; existing hooks are never modified or deleted.</summary>
public sealed class GitHubWebhookRegistration(IHttpClientFactory clients,IConfiguration config,ManagedNetwork network,ILogger<GitHubWebhookRegistration> logger):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if(!config.GetValue("GitHubWebhooks:AutoRegister",false))return;
        // One startup reconciliation; avoid unnecessary polling and API-rate-limit consumption.
        try
        {
            var token=config["GitHubWebhooks:Token"];
            if(string.IsNullOrWhiteSpace(token)||!Uri.TryCreate(network.OrchestraUrl,UriKind.Absolute,out var origin)||
               origin.Scheme!="https"||origin.UserInfo.Length!=0||origin.Query.Length!=0||origin.Fragment.Length!=0||origin.AbsolutePath!="/")
                throw new InvalidOperationException("Webhook registration requires an HTTPS Orchestra origin and dedicated token.");
            var specs=new[]{
                (Path:"/api/v1/orchestra/update/release-webhook",Secret:config["ReleaseWebhook:Secret"],Events:new[]{"release"}),
                (Path:"/api/v1/public/development-webhook",Secret:config["DevelopmentGitHub:WebhookSecret"],Events:new[]{"issues","issue_comment","discussion","discussion_comment"})};
            if(specs.Any(s=>s.Secret is null||s.Secret.Length<32||s.Secret.Length>256)||specs[0].Secret==specs[1].Secret)
                throw new InvalidOperationException("Configure two different webhook secrets first.");
            using var client=clients.CreateClient("development-github");
            client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",token);
            var url="https://api.github.com/repos/"+GitHubPanel.Repository+"/hooks";
            var hooks=new List<JsonObject>();
            for(var page=1;page<=10;page++)
            {
                using var reply=await client.GetAsync(url+"?per_page=100&page="+page,ct);
                reply.EnsureSuccessStatusCode();
                var data=JsonNode.Parse(await reply.Content.ReadAsStringAsync(ct)) as JsonArray??throw new HttpRequestException("Invalid hook list.");
                hooks.AddRange(data.OfType<JsonObject>());
                if(data.Count<100)break;
                if(page==10)throw new InvalidOperationException("Hook inventory too large for safe reconciliation.");
            }
            foreach(var spec in specs)
            {
                var target=origin.GetLeftPart(UriPartial.Authority)+spec.Path;
                var existing=hooks.Where(h=>h["config"]?["url"]?.GetValue<string>()==target).ToArray();
                if(existing.Length>0)
                {
                    // GitHub never returns the existing secret; an existing endpoint needs delivery verification.
                    logger.LogInformation("GitHub webhook endpoint already exists: {Path}. Verify its delivery and events manually.",spec.Path);
                    continue;
                }
                using var created=await client.PostAsJsonAsync(url,new{name="web",active=true,events=spec.Events,config=new{url=target,content_type="json",secret=spec.Secret,insecure_ssl="0"}},ct);
                created.EnsureSuccessStatusCode();
                logger.LogInformation("Registered GitHub webhook endpoint: {Path}. Verify ping in Recent Deliveries.",spec.Path);
            }
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){}
        catch(Exception error)
        {
            // Never log request contents, headers, token or secret.
            logger.LogWarning("GitHub webhook registration did not complete ({ErrorType}). Check configuration and Webhooks write permission.",error.GetType().Name);
        }
    }
}
