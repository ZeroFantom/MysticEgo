using System.Net;
using System.Net.Http.Headers;
using Models.Autorization.Data;
using Models.Autorization.Security;
using Models.Autorization.Services;

namespace Api.Auth;

// Fixed workload-only local pilot; no user/admin bearer, generic proxy or per-person selector.
public static class IdentityOperationsPilotApi
{
    public const string Audience="mysticego.service.identity-operations";
    public const string Scope="identity.operations.read";
    public static bool Map(WebApplication app,WorkloadTrust trust)
    {
        if(!app.Configuration.GetValue<bool>("Authorization:IdentityOperationsPilot:Enabled"))return false;
        if(!app.Environment.IsDevelopment())throw new InvalidOperationException("Identity operations pilot requires Development");
        async Task<IResult> Read(HttpContext c,AuthDbContext db,CancellationToken ct,bool metrics)
        {
            c.Response.Headers.CacheControl="no-store";c.Response.Headers.Pragma="no-cache";
            if(c.Connection.RemoteIpAddress is not {} ip||!IPAddress.IsLoopback(ip)||c.Request.Host.Host!="127.0.0.1"||
                c.Request.Headers.ContainsKey("Origin")||c.Request.Headers.ContainsKey("Cookie")||
                c.Request.Headers.ContainsKey("Forwarded")||c.Request.Headers.Keys.Any(k=>
                    k.StartsWith("X-Forwarded-",StringComparison.OrdinalIgnoreCase)||k.StartsWith("X-Original-",StringComparison.OrdinalIgnoreCase)))
                return (IResult)Results.NotFound();
            if(c.Request.QueryString.HasValue)return Results.BadRequest();
            var headers=c.Request.Headers.Authorization;
            if(headers.Count!=1||!AuthenticationHeaderValue.TryParse(headers[0],out var supplied)||
                !string.Equals(supplied.Scheme,"Bearer",StringComparison.OrdinalIgnoreCase)||
                string.IsNullOrEmpty(supplied.Parameter))return Results.Unauthorized();
            try
            {
                if(!await trust.IsActiveAsync(db,supplied.Parameter,Audience,Scope,ct))return Results.Unauthorized();
                var now=DateTime.UtcNow;
                object result=metrics?await new IdentityObservabilityLedger(db).ReadAsync(now,ct,app.Configuration.GetValue<bool>("Authorization:IdentityWorker:Enabled")):
                    await new IdentityOperationsLedger(db).ReadAsync(now,ct);
                // Recheck the workload registration after collecting the technical snapshot.
                if(!await trust.IsActiveAsync(db,supplied.Parameter,Audience,Scope,ct))return Results.Unauthorized();
                return Results.Ok(result);
            }
            catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
            catch(Exception){return Results.StatusCode(503);}
        }
        app.MapGet("/api/auth/workloads/identity-operations/status",(HttpContext c,AuthDbContext db,CancellationToken ct)=>Read(c,db,ct,false))
            .AllowAnonymous().RequireRateLimiting("auth-sensitive");
        app.MapGet("/api/auth/workloads/identity-operations/metrics",(HttpContext c,AuthDbContext db,CancellationToken ct)=>Read(c,db,ct,true))
            .AllowAnonymous().RequireRateLimiting("auth-sensitive");
        // AllowAnonymous only bypasses the ACCOUNT bearer middleware: dedicated workload validation above is mandatory.
        return true;
    }
}
