using Models.Autorization.Data;
using Models.Autorization.Services;

namespace Api.Auth;

// Default-off development host. No provider is registered by the application today.
public sealed class IdentityBackgroundWorker(IServiceScopeFactory scopes,TimeProvider clock,ILogger<IdentityBackgroundWorker> logger)
    :BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while(!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var scope=scopes.CreateAsyncScope();
                var providers=scope.ServiceProvider.GetServices<IKycProvider>().ToArray();
                if(providers.Length!=1)throw new InvalidOperationException("Exactly one configured worker adapter required");
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                await new KycWebhookWorker(db,providers[0],clock).RunOnceAsync(stoppingToken);
            }
            catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested){break;}
            catch(Exception){logger.LogWarning("identity.worker.iteration-failed");}
            await Task.Delay(TimeSpan.FromSeconds(5),stoppingToken);
        }
    }
}
