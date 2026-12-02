using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Guarded credential lifecycle for the existing mobile agent.
/// Enrollment is authorized by a consumed server-issued ticket, not request-supplied account IDs.</summary>
public sealed class GuardedMobileAgentLifecycle(AuthDbContext db,string realm)
{
    public sealed record Enrollment(Guid Id,string Secret);

    private async Task<bool> Active(Guid owner,Guid session,CancellationToken ct)
    {
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return false;
        var now=DateTime.UtcNow;
        return await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking())
            .AnyAsync(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now&&x.User!.IsActive,ct);
    }

    public async Task<(Enrollment? Credential,bool LimitReached)> EnrollAsync(
        MobileAgentRequests.Ticket ticket,string name,string os,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(operation==Guid.Empty||ticket.Owner==Guid.Empty||ticket.Session==Guid.Empty||
           string.IsNullOrWhiteSpace(name)||name.Length>100||name.Any(char.IsControl)||
           string.IsNullOrWhiteSpace(os)||os.Length>40||os.Any(char.IsControl))return (null,false);
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await Active(ticket.Owner,ticket.Session,ct)||ticket.Expires<=DateTimeOffset.UtcNow)return (null,false);
        if(await db.AccountMobileAgents.CountAsync(x=>x.UserId==ticket.Owner,ct)>=40)return (null,true);
        if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery mutation admission denied.");
        var secret=MobileAgentRequests.Secret();
        var agent=new AccountMobileAgent{Id=Guid.NewGuid(),UserId=ticket.Owner,Name=name.Trim(),
            Os=os.Trim(),SecretHash=MobileAgentRequests.Hash(secret),CreatedUtc=DateTime.UtcNow};
        db.AccountMobileAgents.Add(agent);
        guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.MobileAgentEnrollment,0);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Mobile agent enrollment committed; recovery confirmation unresolved.");
        return (new Enrollment(agent.Id,secret),false);
    }

    public async Task<bool> RevokeAsync(Guid owner,Guid session,Guid target,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(owner==Guid.Empty||session==Guid.Empty||target==Guid.Empty||operation==Guid.Empty)return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await Active(owner,session,ct))return false;
        var query=db.AccountMobileAgents.Where(x=>x.UserId==owner&&x.Id==target&&x.RevokedUtc==null);
        if(!await query.AnyAsync(ct))return false;
        if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery mutation admission denied.");
        var now=DateTime.UtcNow;
        if(await query.ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,now),ct)!=1)
            throw new InvalidOperationException("Mobile agent changed during revocation.");
        await new MobileAgentHistory(db).Revoke(owner,target,now,ct);
        guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.MobileAgentRevocation,0);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Mobile agent revocation committed; recovery confirmation unresolved.");
        return true;
    }
}
