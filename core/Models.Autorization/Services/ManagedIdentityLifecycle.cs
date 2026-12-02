using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Internal;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Internal explicit pilot. Caller identity and session must come from an
/// authenticated, authorized upstream boundary, never from untrusted request fields.
/// No HTTP endpoint, automatic enrollment, or device-token grant is provided.</summary>
public sealed class ManagedIdentityLifecycle(AuthDbContext db,string realm)
{
    public sealed record Provisioned(Guid IdentityId,string Kind,string Secret);

    private async Task AuthorizeAsync(Guid actor,Guid session,DateTimeOffset now,CancellationToken ct)
    {
        if(db.Database.IsNpgsql())
            await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(671021906)",ct);
        else if(!db.Database.IsSqlite())
            throw new InvalidOperationException("Unsupported guarded RBAC provider.");
        if(!await AccountLifecycleLock.AcquireAsync(db,actor,ct)||
            !await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking())
                .AnyAsync(x=>x.UserId==actor&&x.SessionId==session&&x.ExpiresAt>now.UtcDateTime&&x.User!.IsActive,ct)||
            !(await AccessResolver.ReadUserAccessAsync(db,actor,ct)).HasBypass)
            throw new ForbiddenException("Active authorized administrator required.");
    }

    private void RequireContext(Guid actor,Guid session,Guid operation,AuthRecoveryMutationGuard guard)
    {
        ArgumentNullException.ThrowIfNull(guard);
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(!DarkIdentityProof.ValidRealm(realm)||actor==Guid.Empty||session==Guid.Empty||
            operation==Guid.Empty||db.ChangeTracker.Entries().Any())
            throw new InvalidOperationException("Fresh guarded identity context required.");
    }

    public async Task<Provisioned> ProvisionGuardedAsync(Guid actor,Guid session,string name,string kind,
        DateTimeOffset now,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
    {
        RequireContext(actor,session,operation,guard);
        if(string.IsNullOrWhiteSpace(name)||name.Length>160||kind is not ("agent" or "local" or "global" or "audit" or "orchestra"))
            throw new ValidationException("Invalid managed identity.");
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        await AuthorizeAsync(actor,session,now,ct);
        // A committed but unconfirmed enrollment never returns its credential on retry.
        if(!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        var secret=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var identity=new ManagedIdentity{Name=name.Trim(),Kind=kind,SecretHash=BCrypt.Net.BCrypt.HashPassword(secret),CreatedUtc=now.UtcDateTime};
        db.ManagedIdentities.Add(identity);
        guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.ManagedIdentityProvision,0);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Identity provision committed; recovery confirmation unresolved.");
        return new(identity.Id,kind,secret);
    }

    public sealed record Authenticated(Guid Id,string Kind);

    // Share the identity-row lock with revocation and key rotation. Do not return
    // token claims until the authentication write and its independent receipt are confirmed.
    public async Task<Authenticated?> AuthenticateGuardedAsync(Guid identity,string secret,
        AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
    {
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(identity==Guid.Empty||operation==Guid.Empty||string.IsNullOrEmpty(secret)||secret.Length>512)return null;
        var candidate=await db.ManagedIdentities.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==identity&&x.Enabled,ct);
        if(candidate is null||!BCrypt.Net.BCrypt.Verify(secret,candidate.SecretHash))return null;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        var target=db.ManagedIdentities.Where(x=>x.Id==identity&&x.Enabled&&x.SecretHash==candidate.SecretHash&&x.Kind==candidate.Kind);
        if(await target.ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,true),ct)!=1)return null;
        if(!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        if(await target.ExecuteUpdateAsync(q=>q.SetProperty(x=>x.LastAuthenticatedUtc,DateTime.UtcNow),ct)!=1)
            throw new InvalidOperationException("Managed identity changed during authentication.");
        guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.ManagedIdentityAuthentication,0);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Managed identity authentication unconfirmed.");
        return new(identity,candidate.Kind);
    }

    public async Task<bool> RevokeGuardedAsync(Guid actor,Guid session,Guid identity,DateTimeOffset now,
        AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
    {
        RequireContext(actor,session,operation,guard);
        if(identity==Guid.Empty)throw new ValidationException("Identity required.");
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        await AuthorizeAsync(actor,session,now,ct);
        // Same row lock as guarded workload revision changes; disabled identities
        // cannot acquire another key revision or exchange a new service token.
        var target=db.ManagedIdentities.Where(x=>x.Id==identity&&x.Enabled);
        if(await target.ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,true),ct)!=1)return false;
        if(!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        if(await target.ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,false),ct)!=1)
            throw new InvalidOperationException("Managed identity changed during revocation.");
        guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.ManagedIdentityRevoke,0);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Identity revocation committed; recovery confirmation unresolved.");
        return true;
    }
}
