using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using System.Security.Claims;

namespace MysticEgo.Distributed;

// Marks account-only endpoints which must not fall through to legacy/device/service credentials
// when the existing live-session pilot is enabled. No permission is granted by this marker.
[AttributeUsage(AttributeTargets.Class|AttributeTargets.Method)]
public class RequireCurrentAccountAttribute:Attribute { }

// Shared personal history always checks Auth at Orchestra, even outside the broader live-session pilot.
[AttributeUsage(AttributeTargets.Method)]
public sealed class PersonalConversationAttribute:RequireCurrentAccountAttribute { }

public static class LiveAccountBoundary
{
    public enum Decision { Skip, Reject, Validate }

    public static Decision Decide(ClaimsPrincipal user,bool strict,bool anonymous)
    {
        if(strict)
        {
            // A contradictory anonymous marker is a configuration error; never bypass strict access.
            if(anonymous||user.Identity?.IsAuthenticated!=true)return Decision.Reject;
            var kinds=user.FindAll("token_use").ToArray();
            if(kinds.Length>1||kinds.Any(x=>x.Value!="account"))return Decision.Reject;
            var sessions=user.FindAll("mystic_session").ToArray();
            if(sessions.Length!=1||!Guid.TryParse(sessions[0].Value,out var sid)||sid==Guid.Empty)
                return Decision.Reject;
            return Decision.Validate;
        }
        // Compatibility outside marked endpoints: existing pilot behavior.
        return !anonymous&&user.Identity?.IsAuthenticated==true&&user.HasClaim(c=>c.Type=="mystic_session")&&
            !user.HasClaim("token_use","device")?Decision.Validate:Decision.Skip;
    }

    public static void UseLiveAccountBoundary(this WebApplication app,Uri? endpoint,bool personalConversationOnly=false)
    {
        app.Use(async (context,next)=>
        {
            var metadata=context.GetEndpoint()?.Metadata;
            if(personalConversationOnly && metadata?.GetMetadata<PersonalConversationAttribute>() is null)
            {
                await next(context);
                return;
            }
            var decision=Decide(context.User,metadata?.GetMetadata<RequireCurrentAccountAttribute>()!=null,
                metadata?.GetMetadata<IAllowAnonymous>()!=null);
            if(decision==Decision.Skip){await next(context);return;}
            var result=LiveSessionResult.Rejected;
            if(decision==Decision.Validate && endpoint is null) result=LiveSessionResult.Unavailable;
            if(decision==Decision.Validate && endpoint is not null)
            {
                using var client=context.RequestServices.GetRequiredService<IHttpClientFactory>().CreateClient("mysticego-live-session");
                var authorization=context.Request.Headers.Authorization;
                result=await LiveAccountSession.CheckAsync(client,endpoint,authorization.Count==1?authorization[0]:null,context.RequestAborted);
            }
            if(result!=LiveSessionResult.Active)
            {
                app.Logger.LogWarning("auth.session.remote-validation {Outcome}",result);
                context.Response.Headers.CacheControl="no-store";
                context.Response.StatusCode=result==LiveSessionResult.Rejected?StatusCodes.Status401Unauthorized:StatusCodes.Status503ServiceUnavailable;
                return;
            }
            await next(context);
        });
    }
}
