using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;
using System.Text.Json.Serialization;
using Api.Auth.Middleware;
using Models.Autorization.Extensions;
using Models.Autorization.Security;
using Models.Autorization.Services;
using Microsoft.AspNetCore.DataProtection;

namespace Api.Auth;

public static class Program
{
    public static async Task Main(string[] args)
    {
        var builder = WebApplication.CreateBuilder(args);
        builder.Host.UseWindowsService(o=>o.ServiceName="MysticEgo.Auth");

        var url = builder.Configuration["Urls:Http"]
                  ?? "http://127.0.0.1:5400";
        builder.WebHost.UseUrls(url);

        // ── Ядро авторизации
        builder.Services.AddAuthorizationFramework(
            builder.Configuration,
            sectionName: "Authorization");

        if(builder.Configuration.GetValue<bool>("Authorization:Recovery:GuardUserAndRoleMutations")&&
            !builder.Configuration.GetValue<bool>("Authorization:Session:DetectRefreshReplay"))
            throw new InvalidOperationException("Guarded Auth requires refresh replay detection.");
        GuardedAccountMutations.Register(builder.Services,builder.Configuration);

        // ── MVC + глобальный ToolAuthorizationFilter + JSON
        builder.Services
            .AddControllers(o =>
            {
                // Глобальный фильтр — проверяет права на каждый запрос.
                // Отключается через [AllowAnonymous] / [SkipPermission] / [SkipTool].
                o.AddToolAuthorizationFilter();
            })
            .AddJsonOptions(o =>
            {
                o.JsonSerializerOptions.PropertyNamingPolicy =
                    JsonNamingPolicy.CamelCase;
                o.JsonSerializerOptions.DefaultIgnoreCondition =
                    JsonIgnoreCondition.WhenWritingNull;
                o.JsonSerializerOptions.Converters.Add(
                    new JsonStringEnumConverter());
            });

        builder.Services.AddEndpointsApiExplorer();
        builder.Services.AddSwaggerGen();

        // Разрешённые адреса трёх фронтендов берём из конфигурации.
        // localhost и 127.0.0.1 — разные Origin для браузера.
        var allowedOrigins = builder.Configuration
            .GetSection("AllowedOrigins")
            .Get<string[]>() ?? Array.Empty<string>();

        builder.Services.AddCors(options =>
        {
            options.AddDefaultPolicy(policy =>
            {
                policy.WithOrigins(allowedOrigins)
                    .AllowAnyHeader()
                    .AllowAnyMethod()
                    .AllowCredentials();
            });
        });

        builder.Services.AddSingleton<Api.Auth.Controllers.AccountPresentationStore>();
        builder.Services.AddSingleton<Models.Autorization.Services.QrSignIn>();
        builder.Services.AddSingleton<Models.Autorization.Services.DeviceActionQueue>();
        builder.Services.AddSingleton<Models.Autorization.Services.MobileAgentRequests>();
        // External account linking is configuration-gated; no provider credentials in defaults.
        AuthKeyRing.Configure(builder.Services,builder.Configuration);
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddSingleton<Api.Auth.Controllers.PhoneVerification>();
        builder.Services.AddScoped<ExternalLinkIntents>();
        builder.Services.AddScoped<ExternalOAuthFlows>();
        builder.Services.AddSingleton<TelegramOAuthExchange>();
        builder.Services.AddSingleton<VkIdentityProof>();
        builder.Services.AddSingleton<PersonalOAuthExchange>();
        builder.Services.AddScoped<ExternalOAuthCallbacks>();
        // The external service uses the existing AuthService issuance implementation.
        builder.Services.AddScoped<AuthService>();
        builder.Services.AddScoped<Models.Autorization.Services.DarkIdentityRegistry>();
        builder.Services.AddScoped<ExternalLoginService>();
        builder.Services.AddScoped<MessengerIdentityService>();
        builder.Services.AddScoped<TelegramMiniSessions>();
        builder.Services.AddScoped<MessengerIngress>();
        builder.Services.AddScoped<MessengerWorldHandoff>();
        builder.Services.AddSingleton<MessengerOutbound>();
        builder.Services.AddScoped<ChatRpRuntime>();
        builder.Services.AddScoped<ChatRpConsentService>();
        builder.Services.AddScoped<ChatRpPreferences>();
        builder.Services.AddSingleton<ChatRpMembership>();
        builder.Services.AddSingleton<ChatRpOutbound>();
        builder.Services.AddScoped<Api.Auth.Controllers.ChatRpGroupDispatch>();
        builder.Services.AddHealthChecks();
        builder.Services.AddTrafficProtection(builder.Configuration);
        builder.Services.AddRateLimiter(options=>
        {
            options.RejectionStatusCode=429;
            options.AddPolicy("auth-sensitive",ctx=>RateLimitPartition.GetFixedWindowLimiter(
                ctx.Connection.RemoteIpAddress?.ToString()??"unknown",_=>new FixedWindowRateLimiterOptions
                {PermitLimit=120,Window=TimeSpan.FromMinutes(1),QueueLimit=0,AutoReplenishment=true}));
            options.AddPolicy("messenger-webhook",ctx=>RateLimitPartition.GetFixedWindowLimiter(
                ctx.Connection.RemoteIpAddress?.ToString()??"unknown",_=>new FixedWindowRateLimiterOptions
                {PermitLimit=120,Window=TimeSpan.FromMinutes(1),QueueLimit=0,AutoReplenishment=true}));
            options.AddPolicy("dark-identity-pilot",ctx=>RateLimitPartition.GetFixedWindowLimiter(
                ctx.Connection.RemoteIpAddress?.ToString()??"unknown",_=>new FixedWindowRateLimiterOptions
                {PermitLimit=6,Window=TimeSpan.FromMinutes(1),QueueLimit=0,AutoReplenishment=true}));
            options.AddPolicy("external-link",ctx=>RateLimitPartition.GetFixedWindowLimiter(
                ctx.Connection.RemoteIpAddress?.ToString()??"unknown",_=>new FixedWindowRateLimiterOptions
                {PermitLimit=12,Window=TimeSpan.FromMinutes(1),QueueLimit=0,AutoReplenishment=true}));
            options.AddPolicy("audit-signup",ctx=>RateLimitPartition.GetFixedWindowLimiter(
                ctx.Connection.RemoteIpAddress?.ToString()??"unknown",_=>new FixedWindowRateLimiterOptions
                {PermitLimit=3,Window=TimeSpan.FromMinutes(15),QueueLimit=0,AutoReplenishment=true}));
        });

        var identityWorker=builder.Configuration.GetValue<bool>("Authorization:IdentityWorker:Enabled");
        if(identityWorker)
        {
            if(!builder.Environment.IsDevelopment())throw new InvalidOperationException("Identity worker requires Development");
            builder.Services.AddHostedService<IdentityBackgroundWorker>();
        }
        var app = builder.Build();

        // Open a durable independent write window BEFORE schema/seed/discovery and
        // before any hosted worker or request starts. No auto-close on shutdown:
        // only the offline independent owner may clear it after verifying all writers stopped.
        if(app.Services.GetService<GuardedAccountMutations>() is { } guarded)
        {
            var window=Guid.NewGuid();
            if(!await guarded.CreateGuard().OpenRuntimeWindowAsync(window))
                throw new InvalidOperationException("Independent Auth runtime write window denied.");
            app.Logger.LogInformation("auth.recovery.runtime-window.opened {Window}",window);
        }
        await app.UseAuthorizationAsync();
        if(identityWorker)
        {
            await using var scope=app.Services.CreateAsyncScope();
            if(scope.ServiceProvider.GetServices<IKycProvider>().Count()!=1)
                throw new InvalidOperationException("Identity worker requires exactly one trusted configured adapter");
        }

        // Only localhost reverse proxies may supply the original client address by default.
        app.UseForwardedHeaders(new ForwardedHeadersOptions { ForwardedHeaders = ForwardedHeaders.XForwardedFor });
        app.UseMysticWebSecurity();
        app.UseMiddleware<ExceptionHandlingMiddleware>();
        app.UseRouting();
        app.UseCors();
        app.UseRateLimiter();
        app.UseAuthentication();
        app.UseAuthorization();

        MfaPilotApi.Map(app);
        PasskeyPilotApi.Map(app);
        MfaStatusApi.Map(app);
        KycStatusPilotApi.Map(app);
        app.MapControllers();
        app.MapAuditRegistration();
        // Public metadata only. Never accepts or returns a password.
        app.MapGet("/api/auth/credential-policy", (Models.Autorization.Configuration.AuthorizationOptions options) =>
            Results.Ok(Models.Autorization.Security.CredentialPolicy.Describe(options.PasswordPolicy))).AllowAnonymous();

        if(app.Configuration.GetValue<bool>("Authorization:IdentityOperationsPilot:Enabled")&&
            !app.Configuration.GetValue<bool>("Authorization:WorkloadTrust:Enabled"))
            throw new InvalidOperationException("Identity operations pilot requires workload trust");
        if(app.Configuration.GetValue<bool>("Authorization:WorkloadTrust:Enabled"))
        {
            var jwt=app.Services.GetRequiredService<Models.Autorization.Configuration.JwtOptions>();
            var grants=app.Configuration.GetSection("Authorization:WorkloadTrust:Grants").Get<WorkloadGrant[]>()??[];
            var trust=new WorkloadTrust(jwt,grants);
            IdentityOperationsPilotApi.Map(app,trust);
            // Explicit provisioning flag; ordinary replicas must not mutate key revisions at startup.
            if(app.Configuration.GetValue<bool>("Authorization:WorkloadTrust:ApplyKeyRevisions"))
            {
                if(app.Configuration.GetValue<bool>("Authorization:Recovery:GuardUserAndRoleMutations"))
                    throw new InvalidOperationException("Legacy startup workload revision provisioning is disabled with guarded mutations. Use a separately authorized guarded offline operation.");
                await using var scope=app.Services.CreateAsyncScope();
                await trust.ApplyKeyRevisionsAsync(scope.ServiceProvider.GetRequiredService<Models.Autorization.Data.AuthDbContext>(),default);
                app.Logger.LogInformation("auth.workload.key-revisions.applied");
            }
            app.MapPost("/api/auth/workloads/token",async (HttpContext context,WorkloadProof proof,
                Models.Autorization.Data.AuthDbContext db,CancellationToken ct)=>
            {
                context.Response.Headers.CacheControl="no-store";
                var issued=await trust.ExchangeAsync(db,proof,DateTimeOffset.UtcNow,ct);
                if(issued is null)
                {
                    app.Logger.LogWarning("auth.workload.exchange.rejected");
                    return (IResult)Results.Unauthorized();
                }
                app.Logger.LogInformation("auth.workload.exchange.succeeded");
                return Results.Ok(issued);
            }).AllowAnonymous().RequireRateLimiting("auth-sensitive")
              .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(8192));
            // Fixed operation, no caller-chosen audience, scope or identity. The token is the credential.
            app.MapGet("/api/auth/workloads/validate-peer",async (HttpContext context,
                Models.Autorization.Data.AuthDbContext db,CancellationToken ct)=>
            {
                context.Response.Headers.CacheControl="no-store";
                var headers=context.Request.Headers.Authorization;
                if(headers.Count!=1||!System.Net.Http.Headers.AuthenticationHeaderValue.TryParse(headers[0],out var supplied)||
                   !supplied.Scheme.Equals("Bearer",StringComparison.OrdinalIgnoreCase)||string.IsNullOrEmpty(supplied.Parameter))
                    return (IResult)Results.Unauthorized();
                var active=await trust.IsActiveAsync(db,supplied.Parameter,"mysticego.service.orchestra","managed.peers.verify",ct);
                if(!active)return Results.Unauthorized();
                return Results.NoContent();
            }).AllowAnonymous().RequireRateLimiting("auth-sensitive");
        }

        var publicationPath=app.Configuration["Authorization:TrustPublication:PackagePath"];
        var provisionerPath=app.Configuration["Authorization:TrustPublication:ProvisionerPublicKeyPath"];
        if(!string.IsNullOrWhiteSpace(publicationPath)||!string.IsNullOrWhiteSpace(provisionerPath))
        {
            if(string.IsNullOrWhiteSpace(publicationPath)||string.IsNullOrWhiteSpace(provisionerPath)||
               !Path.IsPathFullyQualified(publicationPath)||!Path.IsPathFullyQualified(provisionerPath))
                throw new InvalidOperationException("Invalid trust publication paths");
            var jwt=app.Services.GetRequiredService<Models.Autorization.Configuration.JwtOptions>();
            var publication=new SignedPublicTrust(File.ReadAllText(provisionerPath),jwt.Issuer,jwt.Audience,publicationPath);
            app.MapGet("/api/auth/trust/publication",(HttpContext context)=>
            {
                context.Response.Headers.CacheControl="no-store";
                try
                {
                    var bytes=SignedPublicTrust.ReadBounded(publicationPath);
                    publication.VerifyForServing(bytes);
                    return Results.Bytes(bytes,"application/json");
                }
                catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or InvalidOperationException or
                    JsonException or System.Security.Cryptography.CryptographicException or ArgumentException or FormatException or OverflowException)
                {
                    return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
                }
            }).AllowAnonymous().RequireRateLimiting("auth-sensitive");
        }

        app.MapGet("/health", () => Results.Json(new
        {
            status = "ok",
            service = "MysticEgo.Authorization.Service",
            timestamp = DateTime.UtcNow,
        }));

        if (app.Environment.IsDevelopment())
        {
            app.UseSwagger();
            app.UseSwaggerUI(c =>
            {
                c.SwaggerEndpoint("/swagger/v1/swagger.json",
                    "MysticEgo.Authorization v1");
                c.RoutePrefix = "swagger";
            });
        }

        await app.RunAsync();
    }
}