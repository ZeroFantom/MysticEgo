using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Trusted public signup boundary. The caller validates password policy and
/// current document versions. Only the server constructs the user; no role input.</summary>
public sealed class GuardedAccountRegistration(AuthDbContext db)
{
    private static readonly string[] Scopes=["avatar-desktop","browser-control","desktop-control","screen-capture",
        "recording","replay","peripherals","vendor-updates","game-control"];
    public async Task<bool> RegisterAsync(User user,string terms,string privacy,string license,string version,
        string[] enabled,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        AuthRecoveryMutationGuard.RequireClean(db);
        if(db.ChangeTracker.Entries().Any()||operation==Guid.Empty||user.Id==Guid.Empty||
            !CredentialPolicy.ValidLogin(user.Login)||string.IsNullOrEmpty(user.PasswordHash)||
            !user.IsActive||user.CreatedByUserId is not null||user.UserRoles.Count!=0||
            new[]{terms,privacy,license,version}.Any(x=>string.IsNullOrWhiteSpace(x)||x.Length>40)||
            enabled is null||enabled.Length>Scopes.Length||enabled.Distinct(StringComparer.Ordinal).Count()!=enabled.Length||
            enabled.Any(x=>!Scopes.Contains(x,StringComparer.Ordinal)))return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(await db.Users.AnyAsync(x=>x.Login==user.Login||x.Id==user.Id,ct))return false;
        if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery admission denied.");
        db.Users.Add(user);
        var now=DateTime.UtcNow;
        db.AuditRegistrationAcceptances.Add(new(){UserId=user.Id,TermsVersion=terms,PrivacyVersion=privacy,AcceptedUtc=now});
        db.AccountLicenseAcceptances.Add(new(){UserId=user.Id,Version=license,AcceptedUtc=now});
        foreach(var scope in Scopes)
            db.AccountFeatureConsents.Add(new(){UserId=user.Id,Scope=scope,PolicyVersion=version,
                Enabled=enabled.Contains(scope,StringComparer.Ordinal),UpdatedUtc=now});
        guard.RecordCommittedMutation(db,operation,"public-registration",0);
        await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))throw new InvalidOperationException("Registration confirmation unresolved.");
        return true;
    }
}
