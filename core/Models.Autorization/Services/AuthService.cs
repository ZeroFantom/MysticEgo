using Microsoft.EntityFrameworkCore;
using System.Data;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Logging;
using Models.Autorization.Configuration;
using Models.Autorization.Contracts.Responses;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

public sealed class AuthService : IAuthService
{
    private readonly AuthDbContext _db;
    private readonly IPasswordHasher _hasher;
    private readonly IJwtTokenService _jwt;
    private readonly AuthorizationOptions _opt;
    private readonly ILogger<AuthService> _log;
    private readonly DesktopPairing _pairing;
    private readonly AuthRecoveryMutationGuard? _issuanceGuard;

    public AuthService(
        AuthDbContext db,
        IPasswordHasher hasher,
        IJwtTokenService jwt,
        AuthorizationOptions opt,
        ILogger<AuthService> log, DesktopPairing pairing,AuthRecoveryMutationGuard? issuanceGuard=null)
    {
        _db = db;
        _hasher = hasher;
        _jwt = jwt;
        _opt = opt;
        _log = log;
        _pairing = pairing;
        _issuanceGuard=issuanceGuard;
    }

    public async Task<AuthResponse?> LoginAsync(
        string login, string password, string? ip, string? userAgent, CancellationToken ct)
    {
        var owner=await _db.Users.AsNoTracking().Where(u=>u.Login==login).Select(u=>(Guid?)u.Id).SingleOrDefaultAsync(ct);
        if(owner is null)return null;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,owner.Value,ct))return null;
        var user = await _db.Users
            .Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Id==owner.Value&&u.Login == login, ct);

        if (user is null || !user.IsActive) return null;
        if (!_hasher.Verify(password, user.PasswordHash)) return null;
        if(!await MfaSessionPolicy.AllowsAsync(_db,user.Id,null,ct))return null;

        user.LastLoginAt = DateTime.UtcNow;
        var issuance=await BeginIssuanceAsync(ct);
        var response = await BuildAuthResponseAsync(user, ip, userAgent, ct);
        if(response is null)
        {
            if(issuance!=Guid.Empty)throw new InvalidOperationException("Admitted session did not issue credentials.");
            return null;
        }
        await RecordIssuanceAsync(issuance,"password-session",ct);
        await tx.CommitAsync(ct);
        await ConfirmIssuanceAsync(issuance,ct);
        _log.LogInformation("Login OK: {Login} ({UserId})", user.Login, user.Id);
        return response;
    }

    // Internal pilot ceremony only; no HTTP route until enrollment, all login paths and
    // distributed password-rate limits have been accepted. One challenge/window per account.
    public async Task<string?> BeginMfaLoginAsync(string login,string password,string realm,DateTimeOffset now,CancellationToken ct,IReadOnlySet<Guid>? pilotAccounts=null)
    {
        if(string.IsNullOrWhiteSpace(login)||login.Length>160||string.IsNullOrEmpty(password)||
           password.Length>1024||string.IsNullOrWhiteSpace(realm)||realm.Length>256)return null;
        var owner=await _db.Users.AsNoTracking().Where(x=>x.Login==login).Select(x=>(Guid?)x.Id).SingleOrDefaultAsync(ct);
        if(owner is null||(pilotAccounts is not null&&!pilotAccounts.Contains(owner.Value)))return null;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,owner.Value,ct))return null;
        var user=await _db.Users.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==owner.Value&&x.Login==login&&x.IsActive,ct);
        if(user is null)return null;
        var utc=now.UtcDateTime;
        var reserved=await _db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO mfa_password_windows ("UserId","ExpiresUtc","Attempts")
            VALUES ({owner.Value},{utc.AddMinutes(5)},{1})
            ON CONFLICT ("UserId") DO UPDATE SET
                "ExpiresUtc"=CASE WHEN mfa_password_windows."ExpiresUtc"<={utc} THEN excluded."ExpiresUtc" ELSE mfa_password_windows."ExpiresUtc" END,
                "Attempts"=CASE WHEN mfa_password_windows."ExpiresUtc"<={utc} THEN 1 ELSE mfa_password_windows."Attempts"+1 END
            WHERE mfa_password_windows."ExpiresUtc"<={utc} OR mfa_password_windows."Attempts"<5
            """,ct);
        if(reserved!=1)return null;
        if(!await MfaSessionPolicy.HasFactorHistoryAsync(_db,user.Id,ct)||!_hasher.Verify(password,user.PasswordHash))
        {await tx.CommitAsync(ct);return null;}
        var factor=await _db.Set<AccountTotpFactor>().AsNoTracking()
            .SingleOrDefaultAsync(x=>x.UserId==user.Id&&x.Enabled,ct);
        if(factor is null){await tx.CommitAsync(ct);return null;}
        var challenge=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var hash=HashRefreshToken(realm+":"+challenge);
        var fingerprint=HashRefreshToken(user.PasswordHash);
        var expires=now.UtcDateTime.AddMinutes(5);
        var inserted=await _db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO mfa_login_challenges ("UserId","FactorId","ChallengeHash","CredentialFingerprint","ExpiresUtc","Attempts","Consumed")
            SELECT {user.Id},{factor.FactorId},{hash},{fingerprint},{expires},{0},{false}
            WHERE EXISTS (SELECT 1 FROM users WHERE "Id"={user.Id} AND "IsActive"={true} AND "PasswordHash"={user.PasswordHash})
              AND EXISTS (SELECT 1 FROM account_totp_factors WHERE "UserId"={user.Id} AND "FactorId"={factor.FactorId} AND "Enabled"={true})
            ON CONFLICT ("UserId") DO UPDATE SET
                "FactorId"=excluded."FactorId","ChallengeHash"=excluded."ChallengeHash",
                "CredentialFingerprint"=excluded."CredentialFingerprint","ExpiresUtc"=excluded."ExpiresUtc",
                "Attempts"=0,"Consumed"={false}
            WHERE mfa_login_challenges."ExpiresUtc"<={now.UtcDateTime}
            """,ct);
        if(inserted!=1){await tx.CommitAsync(ct);return null;}
        await tx.CommitAsync(ct);
        _log.LogInformation("auth.mfa.challenge.created");
        return challenge;
    }

    public async Task<AuthResponse?> CompleteMfaLoginAsync(string challenge,string? code,string realm,
        Microsoft.AspNetCore.DataProtection.IDataProtectionProvider protection,DateTimeOffset now,
        string? ip,string? userAgent,CancellationToken ct,IReadOnlySet<Guid>? pilotAccounts=null)
    {
        if(challenge is not {Length:64}||challenge.Any(c=>!(c is >= '0' and <= '9' or >= 'A' and <= 'F'))||
            string.IsNullOrWhiteSpace(realm)||realm.Length>256)return null;
        var hash=HashRefreshToken(realm+":"+challenge);
        var owner=await _db.Set<MfaLoginChallenge>().AsNoTracking().Where(x=>x.ChallengeHash==hash)
            .Select(x=>(Guid?)x.UserId).SingleOrDefaultAsync(ct);
        if(owner is null||(pilotAccounts is not null&&!pilotAccounts.Contains(owner.Value)))return null;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,owner.Value,ct))return null;
        // Reserve an attempt before checking the code. A failed verification commits the attempt.
        // The row lock serializes concurrent completions and the per-account window cannot be reset early.
        var reserved=await _db.Set<MfaLoginChallenge>()
            .Where(x=>x.ChallengeHash==hash&&!x.Consumed&&x.ExpiresUtc>now.UtcDateTime&&x.Attempts<5)
            .ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Attempts,x=>x.Attempts+1),ct);
        if(reserved!=1)return null;
        var row=await _db.Set<MfaLoginChallenge>().AsNoTracking().SingleAsync(x=>x.ChallengeHash==hash,ct);
        var user=await _db.Users.Include(u=>u.UserRoles).ThenInclude(ur=>ur.Role)
            .SingleOrDefaultAsync(x=>x.Id==row.UserId&&x.IsActive,ct);
        if(user is null||HashRefreshToken(user.PasswordHash)!=row.CredentialFingerprint||
            !await new TotpFactorLedger(_db,protection,realm).VerifyAndConsumeAsync(row.UserId,code,now,ct,row.FactorId))
        {
            await tx.CommitAsync(ct);
            _log.LogWarning("auth.mfa.challenge.rejected");
            return null;
        }
        var consumed=await _db.Set<MfaLoginChallenge>().Where(x=>x.ChallengeHash==hash&&!x.Consumed)
            .ExecuteUpdateAsync(set=>set.SetProperty(x=>x.Consumed,true),ct);
        if(consumed!=1)return null;
        user.LastLoginAt=now.UtcDateTime;
        var issuance=await BeginIssuanceAsync(ct);
        var response=await BuildAuthResponseAsync(user,ip,userAgent,ct,verifiedFactor:row.FactorId);
        if(response is null)
        {
            if(issuance!=Guid.Empty)throw new InvalidOperationException("Admitted session did not issue credentials.");
            return null;
        }
        await RecordIssuanceAsync(issuance,"mfa-session",ct);
        await tx.CommitAsync(ct);
        await ConfirmIssuanceAsync(issuance,ct);
        _log.LogInformation("auth.mfa.challenge.succeeded");
        return response;
    }

    // Internal named-account pilot. No public routes or account enumeration API.
    public async Task<PasskeyLedger.Ticket?> BeginPasskeyLoginAsync(string login,string realm,string origin,
        IReadOnlySet<Guid> pilotAccounts,DateTimeOffset now,CancellationToken ct)
    {
        if(string.IsNullOrWhiteSpace(login)||login.Length>160||!DarkIdentityProof.ValidRealm(realm)||
            !PasskeyLedger.ValidOrigin(origin)||pilotAccounts.Count is <1 or >20)return null;
        var owner=await _db.Users.AsNoTracking().Where(x=>x.Login==login).Select(x=>(Guid?)x.Id).SingleOrDefaultAsync(ct);
        if(owner is null||!pilotAccounts.Contains(owner.Value))return null;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,owner.Value,ct))return null;
        var user=await _db.Users.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==owner.Value&&x.Login==login&&x.IsActive,ct);
        if(user is null)return null;
        var ticket=await new PasskeyLedger(_db,_hasher,realm,origin).BeginLoginLockedAsync(user,now,ct);
        if(ticket is not null)await tx.CommitAsync(ct);
        return ticket;
    }

    public async Task<AuthResponse?> CompletePasskeyLoginAsync(Guid challenge,string responseJson,string? code,
        string realm,string origin,IReadOnlySet<Guid> pilotAccounts,
        Microsoft.AspNetCore.DataProtection.IDataProtectionProvider protection,DateTimeOffset now,
        string? ip,string? userAgent,CancellationToken ct)
    {
        if(challenge==Guid.Empty||responseJson is not {Length:>0 and <=65536}||
            !DarkIdentityProof.ValidRealm(realm)||!PasskeyLedger.ValidOrigin(origin)||pilotAccounts.Count is <1 or >20)return null;
        var owner=await _db.Set<PasskeyCeremony>().AsNoTracking().Where(x=>x.Id==challenge&&x.Purpose=="login")
            .Select(x=>(Guid?)x.UserId).SingleOrDefaultAsync(ct);
        if(owner is null||!pilotAccounts.Contains(owner.Value))return null;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,owner.Value,ct))return null;
        var user=await _db.Users.Include(u=>u.UserRoles).ThenInclude(ur=>ur.Role)
            .SingleOrDefaultAsync(x=>x.Id==owner.Value&&x.IsActive,ct);
        if(user is null)return null;
        var proof=await new PasskeyLedger(_db,_hasher,realm,origin).CompleteLoginLockedAsync(user,challenge,responseJson,code,protection,now,ct);
        if(proof is not { } verified){await tx.CommitAsync(ct);return null;}
        user.LastLoginAt=now.UtcDateTime;
        var issuance=await BeginIssuanceAsync(ct);
        var response=await BuildAuthResponseAsync(user,ip,userAgent,ct,verifiedFactor:verified.Factor,verifiedPasskey:verified.Hash);
        if(response is null)
        {
            if(issuance!=Guid.Empty)throw new InvalidOperationException("Admitted session did not issue credentials.");
            return null;
        }
        await RecordIssuanceAsync(issuance,"passkey-session",ct);
        await tx.CommitAsync(ct);
        await ConfirmIssuanceAsync(issuance,ct);
        _log.LogInformation("auth.passkey.login.succeeded");
        return response;
    }

    public Task<AuthResponse?> RefreshAsync(
        string refreshToken, string? ip, string? userAgent, CancellationToken ct)
        =>_issuanceGuard is null?RefreshCoreAsync(refreshToken,ip,userAgent,null,Guid.Empty,ct):
            RefreshGuardedAsync(refreshToken,ip,userAgent,_issuanceGuard,Guid.NewGuid(),ct);

    public Task<AuthResponse?> RefreshGuardedAsync(string refreshToken,string? ip,string? userAgent,
        AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        AuthRecoveryMutationGuard.RequireClean(_db);
        if(operation==Guid.Empty||!_opt.Session.DetectRefreshReplay)
            throw new InvalidOperationException("Guarded refresh requires replay detection and operation identity.");
        return RefreshCoreAsync(refreshToken,ip,userAgent,guard,operation,ct);
    }

    private async Task<AuthResponse?> RefreshCoreAsync(string refreshToken,string? ip,string? userAgent,
        AuthRecoveryMutationGuard? guard,Guid operation,CancellationToken ct)
    {
        if (!ValidRefreshInput(refreshToken)) return null;
        var hash = HashRefreshToken(refreshToken);
        var owner=await _db.RefreshTokens.AsNoTracking().Where(t=>t.Token==hash).Select(t=>(Guid?)t.UserId).SingleOrDefaultAsync(ct);
        if(owner is null&&_opt.Session.DetectRefreshReplay)
            owner=await _db.ConsumedRefreshTokens.AsNoTracking().Where(t=>t.TokenHash==hash).Select(t=>(Guid?)t.UserId).SingleOrDefaultAsync(ct);
        if(owner is null)return null;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,owner.Value,ct))return null;
        var stored = await _db.RefreshTokens
            .Include(t => t.User).ThenInclude(u => u!.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(t => t.Token == hash, ct);

        if (stored is null)
        {
            if(guard is not null)
            {
                var receipt=await _db.ConsumedRefreshTokens.AsNoTracking()
                    .SingleOrDefaultAsync(x=>x.TokenHash==hash&&x.UserId==owner.Value&&x.ExpiresUtc>DateTime.UtcNow,ct);
                if(receipt is null)return null;
                if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery admission denied.");
                var removed=await _db.RefreshTokens.Where(x=>x.UserId==receipt.UserId&&x.SessionId==receipt.SessionId).ExecuteDeleteAsync(ct);
                guard.RecordCommittedMutation(_db,operation,"refresh-replay",removed);
                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                if(!await guard.CompleteAsync(operation,ct))throw new InvalidOperationException("Replay revocation confirmation unresolved.");
                return null;
            }
            if (_opt.Session.DetectRefreshReplay) await RevokeReplayedSessionAsync(hash, ct);
            await tx.CommitAsync(ct);
            return null;
        }
        if (stored.ExpiresAt <= DateTime.UtcNow || stored.User is null || !stored.User.IsActive)
            return null;
        if(!await MfaSessionPolicy.AllowsAsync(_db,stored.UserId,stored.MfaFactorId,ct)||
            !await MfaSessionPolicy.PasskeyActiveAsync(_db,stored.UserId,stored.PasskeyCredentialHash,ct))return null;

        if (_opt.Session.DetectRefreshReplay)
        {
            // Bounded opportunistic cleanup; no unbounded delete on the request path.
            var now = DateTime.UtcNow;
            var expired = await _db.ConsumedRefreshTokens.AsNoTracking()
                .Where(x => x.ExpiresUtc <= now).OrderBy(x => x.ExpiresUtc)
                .Select(x => x.TokenHash).Take(128).ToArrayAsync(ct);
            if (expired.Length != 0)
                await _db.ConsumedRefreshTokens.Where(x => expired.Contains(x.TokenHash) && x.ExpiresUtc <= now)
                    .ExecuteDeleteAsync(ct);
        }

        if(guard is not null&&!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery admission denied.");
        AuthResponse? response;
        try { response = await BuildAuthResponseAsync(stored.User, ip, userAgent, ct, stored); }
        catch (DbUpdateConcurrencyException) when(guard is null)
        {
            // SaveChanges rolls back both the token rotation and its receipt on a lost race.
            _db.ChangeTracker.Clear();
            if (_opt.Session.DetectRefreshReplay) await RevokeReplayedSessionAsync(hash, ct);
            await tx.CommitAsync(ct);
            return null;
        }

        catch (DbUpdateException) when (guard is null&&_opt.Session.DetectRefreshReplay)
        {
            // Some providers can report a duplicate receipt insert before the CAS update.
            _db.ChangeTracker.Clear();
            if (!await RevokeReplayedSessionAsync(hash, ct)) throw;
            await tx.CommitAsync(ct);
            return null;
        }

        if(response is null)
        {
            if(guard is not null)throw new InvalidOperationException("Admitted refresh did not produce a successor.");
            return null;
        }
        if(guard is not null)
        {
            guard.RecordCommittedMutation(_db,operation,"refresh-rotation",0);
            await _db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        if(guard is not null&&!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Refresh confirmation unresolved.");
        _log.LogInformation("auth.session.refresh.succeeded");
        return response;
    }

    private async Task<bool> RevokeReplayedSessionAsync(string hash, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var receipt = await _db.ConsumedRefreshTokens.AsNoTracking()
            .SingleOrDefaultAsync(x => x.TokenHash == hash && x.ExpiresUtc > now, ct);
        if (receipt is null) return false;
        var revoked = await _db.RefreshTokens
            .Where(x => x.UserId == receipt.UserId && x.SessionId == receipt.SessionId)
            .ExecuteDeleteAsync(ct);
        _log.LogWarning("auth.session.refresh.replay {RevokedSessions}", revoked);
        return true;
    }

    public async Task<bool> LogoutAsync(string refreshToken, CancellationToken ct)
    {
        if(_issuanceGuard is not null)return await LogoutGuardedAsync(refreshToken,_issuanceGuard,Guid.NewGuid(),ct);
        if (!ValidRefreshInput(refreshToken)) return false;
        var hash = HashRefreshToken(refreshToken);
        var owner=await _db.RefreshTokens.AsNoTracking().Where(t=>t.Token==hash)
            .Select(t=>(Guid?)t.UserId).SingleOrDefaultAsync(ct);
        if(owner is null)return false;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,owner.Value,ct))return false;
        var removed=await _db.RefreshTokens.Where(t=>t.Token==hash&&t.UserId==owner.Value).ExecuteDeleteAsync(ct);
        await tx.CommitAsync(ct);
        return removed==1;
    }

    public async Task<bool> LogoutGuardedAsync(string refreshToken,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        AuthRecoveryMutationGuard.RequireClean(_db);
        if(!ValidRefreshInput(refreshToken))return false;
        var hash=HashRefreshToken(refreshToken);
        var owner=await _db.RefreshTokens.AsNoTracking().Where(t=>t.Token==hash)
            .Select(t=>(Guid?)t.UserId).SingleOrDefaultAsync(ct);
        if(owner is null)return false;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,owner.Value,ct))return false;
        var target=_db.RefreshTokens.Where(t=>t.Token==hash&&t.UserId==owner.Value);
        if(!await target.AnyAsync(ct))return false;
        if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery admission denied.");
        var removed=await target.ExecuteDeleteAsync(ct);
        guard.RecordCommittedMutation(_db,operation,"logout-refresh",removed);
        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))throw new InvalidOperationException("Logout confirmation unresolved.");
        return removed==1;
    }

    public async Task<int> RevokeAllAsync(Guid userId, CancellationToken ct)
    {
        if(_issuanceGuard is not null)
        {
            var result=await _issuanceGuard.RevokeAllSessionsAsync(_db,userId,Guid.NewGuid(),ct);
            if(!result.AuthorityConfirmed)throw new InvalidOperationException("Session revocation confirmation unresolved.");
            return result.SessionsRemoved;
        }
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,userId,ct))return 0;
        var removed=await _db.RefreshTokens.Where(t=>t.UserId==userId).ExecuteDeleteAsync(ct);
        await tx.CommitAsync(ct);
        return removed;
    }

    public async Task<string?> ApproveDesktopAsync(string refreshToken,string challenge,CancellationToken ct)
    {
        if(string.IsNullOrWhiteSpace(refreshToken)||refreshToken.Length>4096||!DesktopPairing.ValidSecret(challenge))return null;
        var hash=HashRefreshToken(refreshToken);
        var stored=await _db.RefreshTokens.AsNoTracking().Include(t=>t.User).FirstOrDefaultAsync(t=>t.Token==hash,ct);
        if(stored is null||stored.ExpiresAt<=DateTime.UtcNow||stored.User?.IsActive!=true)return null;
        if(stored.PasskeyCredentialHash is not null||await MfaSessionPolicy.HasFactorHistoryAsync(_db,stored.UserId,ct))return null;
        return _pairing.Create(stored.UserId,hash,challenge,DateTimeOffset.UtcNow);
    }

    public async Task<AuthResponse?> RedeemDesktopAsync(string code,string verifier,string? ip,string? userAgent,CancellationToken ct)
    {
        var grant=_pairing.Consume(code,verifier,DateTimeOffset.UtcNow);
        if(grant is not { } g)return null;
        await using var tx=await _db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(_db,g.UserId,ct))return null;
        var stored=await _db.RefreshTokens.Include(t=>t.User).ThenInclude(u=>u!.UserRoles).ThenInclude(ur=>ur.Role)
            .FirstOrDefaultAsync(t=>t.Token==g.SourceHash&&t.UserId==g.UserId,ct);
        if(stored is null||stored.ExpiresAt<=DateTime.UtcNow||stored.User?.IsActive!=true)return null;
        if(stored.PasskeyCredentialHash is not null||await MfaSessionPolicy.HasFactorHistoryAsync(_db,stored.UserId,ct))return null;
        _log.LogInformation("Desktop browser pairing redeemed: {UserId}",g.UserId);
        var issuance=await BeginIssuanceAsync(ct);
        var response=await BuildAuthResponseAsync(stored.User,ip,userAgent,ct);
        if(response is null)
        {
            if(issuance!=Guid.Empty)throw new InvalidOperationException("Admitted session did not issue credentials.");
            return null;
        }
        await RecordIssuanceAsync(issuance,"desktop-session",ct);
        await tx.CommitAsync(ct);
        await ConfirmIssuanceAsync(issuance,ct);
        return response;
    }

    /// <summary>
    /// Internal trusted proof path, reachable only after a one-use external login callback.
    /// Resolve the linked account again within the session issuance transaction.
    /// </summary>
    internal async Task<AuthResponse?> IssueVerifiedExternalSessionAsync(ExternalIdentityKey proof,
        DateTime flowStartedUtc, string? ip, string? userAgent, CancellationToken ct)
    {
        if (!proof.Valid || proof.Provider=="phone") return null;
        await using var tx = await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        var account = await _db.ExternalIdentities.AsNoTracking()
            .Where(i => i.Provider == proof.Provider && i.Realm == proof.Realm && i.Subject == proof.Subject &&
                i.LinkedUtc <= flowStartedUtc)
            .Select(i => (Guid?)i.UserId).SingleOrDefaultAsync(ct);
        if (account is null||!await AccountLifecycleLock.AcquireAsync(_db,account.Value,ct)) return null;
        var user = await _db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .SingleOrDefaultAsync(u => u.Id == account.Value && u.IsActive, ct);
        if (user is null||await MfaSessionPolicy.HasFactorHistoryAsync(_db,user.Id,ct)) return null;
        user.LastLoginAt = DateTime.UtcNow;
        var issuance=await BeginIssuanceAsync(ct);
        var response = await BuildAuthResponseAsync(user, ip, userAgent, ct, externalProof: proof);
        if(response is null)
        {
            if(issuance!=Guid.Empty)throw new InvalidOperationException("Admitted session did not issue credentials.");
            return null;
        }
        await RecordIssuanceAsync(issuance,"external-session",ct);
        await tx.CommitAsync(ct);
        await ConfirmIssuanceAsync(issuance,ct);
        return response;
    }

    // All supported session issuance paths share the same independent admission.
    // These helpers must run in the existing account-locked transaction; no token
    // is returned until the independent authority confirms the committed receipt.
    private async Task<Guid> BeginIssuanceAsync(CancellationToken ct)
    {
        if(_issuanceGuard is null)return Guid.Empty;
        if(_db.Database.CurrentTransaction is null)throw new InvalidOperationException("Session issuance requires transaction.");
        var operation=Guid.NewGuid();
        if(!await _issuanceGuard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery admission denied.");
        return operation;
    }
    private async Task RecordIssuanceAsync(Guid operation,string kind,CancellationToken ct)
    {
        if(operation==Guid.Empty)return;
        _issuanceGuard!.RecordCommittedMutation(_db,operation,kind,0);
        await _db.SaveChangesAsync(ct);
    }
    private async Task ConfirmIssuanceAsync(Guid operation,CancellationToken ct)
    {
        if(operation!=Guid.Empty&&!await _issuanceGuard!.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Session issuance confirmation unresolved.");
    }

    private async Task<AuthResponse?> BuildAuthResponseAsync(
        User user, string? ip, string? userAgent, CancellationToken ct, RefreshToken? existing = null, ExternalIdentityKey? externalProof = null, Guid? verifiedFactor = null, string? verifiedPasskey = null)
    {
        if(!await MfaSessionPolicy.AllowsAsync(_db,user.Id,existing?.MfaFactorId??verifiedFactor,ct)||
            !await MfaSessionPolicy.PasskeyActiveAsync(_db,user.Id,existing?.PasskeyCredentialHash??verifiedPasskey,ct))return null;
        var roleCodes = user.UserRoles.Select(ur => ur.Role.Code).ToList();

        var roleIds = user.UserRoles.Select(x=>x.RoleId).ToArray();
        var permissions = await _db.RolePermissions.AsNoTracking().Where(rp=>roleIds.Contains(rp.RoleId))
            .Select(rp=>rp.Permission.Code).Distinct().ToListAsync(ct);
        var refresh = _jwt.GenerateRefreshToken();

        var now = DateTime.UtcNow;
        var session = existing ?? new RefreshToken { UserId = user.Id, CreatedAt = now, MfaFactorId = verifiedFactor, PasskeyCredentialHash = verifiedPasskey };
        session.SessionId ??= Guid.NewGuid();
        if (existing is not null && _opt.Session.DetectRefreshReplay)
        {
            // The receipt and concurrency-checked rotation commit in the same SaveChanges transaction.
            _db.ConsumedRefreshTokens.Add(new ConsumedRefreshToken
            {
                TokenHash = existing.Token,
                UserId = existing.UserId,
                SessionId = session.SessionId.Value,
                ExpiresUtc = existing.ExpiresAt
            });
        }
        session.Token = HashRefreshToken(refresh);
        session.ExpiresAt = now.AddDays(_opt.Jwt.RefreshTokenDays);
        session.LastSeenUtc = now;
        session.CreatedByIp = ip is { Length: >64 } ? ip[..64] : ip;
        // Preserve known device metadata when an intermediate client omits User-Agent on refresh.
        if (!string.IsNullOrWhiteSpace(userAgent)) session.UserAgent = userAgent.Length > 500 ? userAgent[..500] : userAgent;
        if (existing is null) _db.RefreshTokens.Add(session);
        if (externalProof is not null)
            _db.ExternalIdentityAudits.Add(new ExternalIdentityAudit
            {
                UserId = user.Id, SessionId = session.SessionId.Value,
                Provider = externalProof.Provider, Realm = externalProof.Realm,
                Action = "login", OccurredUtc = now
            });

        await _db.SaveChangesAsync(ct);

        var (access, expires) = _jwt.GenerateAccessToken(user, roleCodes, permissions, session.SessionId);
        return new AuthResponse
        {
            AccessToken = access,
            RefreshToken = refresh,
            ExpiresAt = expires,
            User = ToUserDto(user),
        };
    }

    private static bool ValidRefreshInput(string? token) => !string.IsNullOrWhiteSpace(token) && token.Length <= 4096;
    private static string HashRefreshToken(string raw)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));
    internal static UserDto ToUserDto(User u) => new()
    {
        Id = u.Id,
        Login = u.Login,
        Nickname = u.Nickname,
        AvatarUrl = u.AvatarUrl,
        StatusText = u.StatusText,
        IsActive = u.IsActive,
        CreatedAt = u.CreatedAt,
        LastLoginAt = u.LastLoginAt,
        CreatedByUserId = u.CreatedByUserId,
        Roles = u.UserRoles.Select(ur => new UserRoleDto
        {
            RoleId = ur.RoleId,
            Code = ur.Role.Code,
            DisplayName = ur.Role.DisplayName,
            IsPrimary = ur.IsPrimary,
            AssignedAt = ur.AssignedAt,
        }).ToList(),
    };
}