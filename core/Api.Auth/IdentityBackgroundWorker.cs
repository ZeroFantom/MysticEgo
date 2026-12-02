using Models.Autorization.Data;
using Models.Autorization.Services;

namespace Api.Auth;

// Default-off development host. No provider is registered by the application today.
public sealed class IdentityBackgroundWorker(IServiceScopeFactory scopes,TimeProvider clock,ILogger<IdentityBackgroundWorker> logger)
    :BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var instance=Guid.NewGuid();
        while(!stoppingToken.IsCancellationRequested)
        {
            var failed=false;
            try
            {
                await using var scope=scopes.CreateAsyncScope();
                var providers=scope.ServiceProvider.GetServices<IKycProvider>().ToArray();
                if(providers.Length!=1)throw new InvalidOperationException("Exactly one configured worker adapter required");
                var db=scope.ServiceProvider.GetRequiredService<AuthDbContext>();
                await new KycWebhookWorker(db,providers[0],clock).RunOnceAsync(stoppingToken);
            }
            catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested){break;}
            catch(Exception){failed=true;logger.LogWarning("identity.worker.iteration-failed");}
            try
            {
                await using var pulseScope=scopes.CreateAsyncScope();
                await new IdentityWorkerHeartbeatLedger(pulseScope.ServiceProvider.GetRequiredService<AuthDbContext>())
                    .PulseAsync(instance,clock.GetUtcNow().UtcDateTime,failed,stoppingToken);
            }
            catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested){break;}
            catch(Exception){logger.LogWarning("identity.worker.heartbeat-failed");}
            await Task.Delay(TimeSpan.FromSeconds(5),stoppingToken);
        }
    }
}
