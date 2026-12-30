using System.Net;
using System.Reflection;
using Api.Auth.Controllers;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

internal static class AccountAdmissionSmoke
{
    // Test the production endpoint limits independently of the global traffic
    // limiter. Send no credentials and never execute a real account mutation.
    internal static async Task Run()
    {
        static string Policy<T>(string action) => typeof(T).GetMethod(action)!
            .GetCustomAttribute<EnableRateLimitingAttribute>()?.PolicyName
            ?? throw new Exception($"Missing admission policy on {action}");

        var builder=WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(server=>server.Listen(IPAddress.Loopback,0));
        builder.Services.AddRateLimiter(options=>{
            options.RejectionStatusCode=429;
            Api.Auth.Program.ConfigureAccountLimits(options);
        });
        await using var app=builder.Build();
        app.UseRouting();
        app.UseRateLimiter();
        app.MapGet("/validate",()=>Results.NoContent())
            .RequireRateLimiting(Policy<AccountSessionsController>(nameof(AccountSessionsController.ValidateCurrent)));
        foreach(var action in new[]{nameof(AuthController.Login),nameof(AuthController.Refresh),nameof(AuthController.Logout)})
            app.MapPost("/"+action,()=>Results.NoContent()).RequireRateLimiting(Policy<AuthController>(action));
        await app.StartAsync();
        try
        {
            var url=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            using var client=new HttpClient(new HttpClientHandler{UseProxy=false}){BaseAddress=new Uri(url)};
            async Task Expect(string route,HttpStatusCode expected=HttpStatusCode.NoContent)
            {
                using var response=route=="validate"?await client.GetAsync(route):await client.PostAsync(route,null);
                if(response.StatusCode!=expected)
                    throw new Exception($"Unexpected {route} status {response.StatusCode}, expected {expected}");
            }
            for(int i=0;i<120;i++)await Expect("validate");
            await Expect("validate",HttpStatusCode.TooManyRequests);
            await Expect("Logout");
            await Expect("Refresh");
            for(int i=0;i<118;i++)await Expect("Login");
            await Expect("Login",HttpStatusCode.TooManyRequests);
            await Expect("validate",HttpStatusCode.TooManyRequests);
            Console.WriteLine("Account validation and credential limits are independent and bounded.");
        }
        finally{await app.StopAsync();}
    }
}
