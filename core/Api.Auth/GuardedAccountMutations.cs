using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Models.Autorization.Data;
using Models.Autorization.Services;
using Npgsql;

namespace Api.Auth;

/// <summary>Explicit HTTP integration pilot for existing user and RBAC mutation routes.
/// Other credential writers are not covered by this flag. No automatic backup publication.
/// Database credentials are confined to the Auth host, with mutation-only capability.</summary>
public sealed class GuardedAccountMutations(NpgsqlDataSource authority,string realm,IServiceScopeFactory scopes):IAsyncDisposable
{
    public string Realm=>realm;
    internal AuthRecoveryMutationGuard CreateGuard()=>new(authority,realm);
    public ValueTask DisposeAsync()=>authority.DisposeAsync();
    public static void Register(IServiceCollection services,IConfiguration configuration)
    {
        if(!configuration.GetValue<bool>("Authorization:Recovery:GuardUserAndRoleMutations"))return;
        var realm=configuration["Authorization:Recovery:Realm"];
        var file=configuration["Authorization:Recovery:MutationConnectionFile"];
        if(string.IsNullOrEmpty(realm)||!System.Text.RegularExpressions.Regex.IsMatch(realm,@"\A[A-Za-z0-9_.-]{1,128}\z")||
            string.IsNullOrWhiteSpace(file)||!Path.IsPathFullyQualified(file))
            throw new InvalidOperationException("Explicit recovery realm and mutation connection file required.");
        var cs=new NpgsqlConnectionStringBuilder(File.ReadAllText(file).Trim());
        if(cs.SslMode!=SslMode.VerifyFull)
            throw new InvalidOperationException("Recovery authority requires PostgreSQL VerifyFull TLS.");
        cs.CommandTimeout=5;cs.Timeout=5;
        services.AddSingleton(sp=>new GuardedAccountMutations(
            NpgsqlDataSource.Create(cs.ConnectionString),realm,sp.GetRequiredService<IServiceScopeFactory>()));
        services.AddScoped(sp=>sp.GetRequiredService<GuardedAccountMutations>().CreateGuard());
    }

    public async Task<IActionResult> RunAsync(ClaimsPrincipal caller,
        Func<IServiceProvider,AuthRecoveryMutationGuard,Guid,CancellationToken,Task<IActionResult>> mutate,CancellationToken ct)
    {
        await using(var check=scopes.CreateAsyncScope())
            if(!await AccountSessionState.IsActiveAsync(check.ServiceProvider.GetRequiredService<AuthDbContext>(),caller,DateTime.UtcNow,ct))
                return new UnauthorizedResult();
        return await RunCredentialAsync(mutate,ct);
    }
    // Credential-based routes only. The trusted AuthService must validate the
    // password or exact refresh row; this wrapper is not an authorization grant.
    internal async Task<IActionResult> RunCredentialAsync(
        Func<IServiceProvider,AuthRecoveryMutationGuard,Guid,CancellationToken,Task<IActionResult>> mutate,CancellationToken ct)
    {
        await using var scope=scopes.CreateAsyncScope();
        try{return await mutate(scope.ServiceProvider,new AuthRecoveryMutationGuard(authority,realm),Guid.NewGuid(),ct);}
        catch(NpgsqlException){return Unconfirmed();}
        catch(InvalidOperationException){return Unconfirmed();}
    }
    public async Task<IResult> RunMinimalAsync(ClaimsPrincipal caller,
        Func<IServiceProvider,AuthRecoveryMutationGuard,Guid,CancellationToken,Task<IResult>> mutate,CancellationToken ct)
    {
        await using(var check=scopes.CreateAsyncScope())
            if(!await AccountSessionState.IsActiveAsync(check.ServiceProvider.GetRequiredService<AuthDbContext>(),caller,DateTime.UtcNow,ct))
                return Results.Unauthorized();
        await using var scope=scopes.CreateAsyncScope();
        try{return await mutate(scope.ServiceProvider,new AuthRecoveryMutationGuard(authority,realm),Guid.NewGuid(),ct);}
        catch(NpgsqlException){return Results.StatusCode(503);}
        catch(InvalidOperationException){return Results.StatusCode(503);}
    }

    public static IActionResult Unconfirmed()=>new ObjectResult(new {code="recovery_authority_unconfirmed",message="Mutation outcome unconfirmed; verify current state before retrying."}){StatusCode=503};
    public static IActionResult Result(bool changed,bool confirmed)=>!changed?new NotFoundResult():
        !confirmed?Unconfirmed():new OkObjectResult(new {success=true});
}
