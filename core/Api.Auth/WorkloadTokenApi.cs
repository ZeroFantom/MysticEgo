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
            var issued=await trust.ExchangeAsync(db,proof,DateTimeOffset.UtcNow,ct,
                context.Request.IsHttps?context.Connection.ClientCertificate:null);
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
}
