using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Trusted in-process phone provider adapter only. Requires a subject returned
/// from the existing one-use verified challenge for this account/session. No public
/// proof submission, phone login, password reset or account recovery.</summary>
public sealed class GuardedVerifiedPhoneLink(AuthDbContext db,IPasswordHasher passwords)
{
    public async Task<ExternalIdentityLinkResult> LinkAsync(Guid owner,Guid session,Guid challenge,string verifiedSubject,
        string password,AuthRecoveryMutationGuard guard,CancellationToken ct)
    {
        AuthRecoveryMutationGuard.RequireClean(db);
        var key=new ExternalIdentityKey("phone","verified-phone:v1",verifiedSubject);
        if(owner==Guid.Empty||session==Guid.Empty||challenge==Guid.Empty||!key.Valid||
            string.IsNullOrEmpty(password)||password.Length>512||db.ChangeTracker.Entries().Any())return ExternalIdentityLinkResult.Unavailable;
        await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return ExternalIdentityLinkResult.Unavailable;
        var now=DateTime.UtcNow;
        var hash=await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking())
            .Where(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now&&x.User!.IsActive)
            .Select(x=>x.User!.PasswordHash).FirstOrDefaultAsync(ct);
        if(hash is null||!passwords.Verify(password,hash))return ExternalIdentityLinkResult.Unavailable;
        if(await db.ExternalIdentities.AnyAsync(x=>x.UserId==owner&&x.Provider==key.Provider&&x.Realm==key.Realm,ct))
            return ExternalIdentityLinkResult.Unavailable;
        // The server-issued verification challenge is also the independent one-use operation.
        if(!await guard.BeginAsync(challenge,ct))throw new InvalidOperationException("Recovery admission denied.");
        var result=await new ExternalIdentityStore(db).RecordVerifiedLink(owner,key,ct);
        if(result==ExternalIdentityLinkResult.Linked)
            db.ExternalIdentityAudits.Add(new(){UserId=owner,SessionId=session,Provider=key.Provider,Realm=key.Realm,Action="linked",OccurredUtc=now});
        guard.RecordCommittedMutation(db,challenge,"verified-phone-link",0);
        await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(challenge,ct))throw new InvalidOperationException("Phone link confirmation unresolved.");
        return result;
    }
}
