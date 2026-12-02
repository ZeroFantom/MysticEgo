using Models.Autorization.Data;
using Models.Autorization.Security;

namespace Api.Auth;

// Same token issuance route in the application and isolated runtime acceptance host.
public static class WorkloadTokenApi
{
    public static void Map(WebApplication app,WorkloadTrust trust)
    {
        app.MapPost("/api/auth/workloads/token",async (HttpContext context,WorkloadProof proof,
            Models.Autorization.Data.AuthDbContext db,CancellationToken ct)=>
        {
            context.Response.Headers.CacheControl="no-store";
            Models.Autorization.Security.WorkloadAccess? issued;
            try
            {
                var guard=context.RequestServices.GetService<AuthRecoveryMutationGuard>();
                if(app.Configuration.GetValue<bool>("Authorization:Recovery:GuardUserAndRoleMutations")&&guard is null)
                    return (IResult)Results.StatusCode(503);
                issued=await trust.ExchangeAsync(db,proof,DateTimeOffset.UtcNow,ct,
                    context.Request.IsHttps?context.Connection.ClientCertificate:null,guard);
            }
            catch(Exception e) when(e is Npgsql.NpgsqlException or InvalidOperationException)
            {
                return (IResult)Results.StatusCode(503);
            }
            if(issued is null)
            {
                app.Logger.LogWarning("auth.workload.exchange.rejected");
                return (IResult)Results.Unauthorized();
            }
            app.Logger.LogInformation("auth.workload.exchange.succeeded");
            return Results.Ok(issued);
        }).AllowAnonymous().RequireRateLimiting("auth-sensitive")
          .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(8192));
    }

    /// <summary>Fixed peer introspection; the resource independently proves certificate possession.</summary>
    public static void MapPeerValidation(WebApplication app,WorkloadTrust trust)
    {
        // Fixed operation, no caller-chosen audience, scope or identity. The token is the credential.
        app.MapGet("/api/auth/workloads/validate-peer",async (HttpContext context,
            Models.Autorization.Data.AuthDbContext db,CancellationToken ct)=>
        {
            context.Response.Headers.CacheControl="no-store";
            var headers=context.Request.Headers.Authorization;
            if(headers.Count!=1||!System.Net.Http.Headers.AuthenticationHeaderValue.TryParse(headers[0],out var supplied)||
               !supplied.Scheme.Equals("Bearer",StringComparison.OrdinalIgnoreCase)||string.IsNullOrEmpty(supplied.Parameter))
                return (IResult)Results.Unauthorized();
            var active=await trust.IsActiveAsync(db,supplied.Parameter,WorkloadTrust.CertificatePilotAudience,
                WorkloadTrust.CertificatePilotScope,ct,allowCertificateBound:true);
            if(!active)return Results.Unauthorized();
            return Results.NoContent();
        }).AllowAnonymous().RequireRateLimiting("auth-sensitive");
    }
}
