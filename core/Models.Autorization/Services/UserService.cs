using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Models.Autorization.Configuration;
using Models.Autorization.Contracts.Requests;
using Models.Autorization.Contracts.Responses;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Internal;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

public sealed class UserService : IUserService
{
    private readonly AuthDbContext _db;
    private readonly IPasswordHasher _hasher;
    private readonly IAccessResolver _access;
    private readonly AuthorizationOptions _opt;
    private readonly ILogger<UserService> _log;

    public UserService(
        AuthDbContext db,
        IPasswordHasher hasher,
        IAccessResolver access,
        AuthorizationOptions opt,
        ILogger<UserService> log)
    {
        _db = db;
        _hasher = hasher;
        _access = access;
        _opt = opt;
        _log = log;
    }

    public async Task<List<UserDto>> ListAsync(Guid callerId, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var q = _db.Users.AsNoTracking()
            .Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .AsQueryable();

        if (!caller.HasBypass)
            q = q.Where(u => u.Id == callerId || u.CreatedByUserId == callerId);

        var list = await q.OrderBy(u => u.CreatedAt).ToListAsync(ct);
        return list.Select(AuthService.ToUserDto).ToList();
    }

    public async Task<UserDto?> GetAsync(Guid id, CancellationToken ct)
    {
        var u = await _db.Users.AsNoTracking()
            .Include(x => x.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(x => x.Id == id, ct);

        return u is null ? null : AuthService.ToUserDto(u);
    }

    public Task<UserDto> CreateAsync(Guid callerId,CreateUserRequest req,CancellationToken ct)
        =>CreateCoreAsync(callerId,req,null,Guid.Empty,null,ct);

    public Task<UserDto> CreateGuardedAsync(Guid callerId,Guid session,CreateUserRequest req,
        AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        AuthRecoveryMutationGuard.RequireClean(_db);
        if(callerId==Guid.Empty||session==Guid.Empty||operation==Guid.Empty||_db.ChangeTracker.Entries().Any())
            throw new InvalidOperationException("Fresh account creation context required.");
        return CreateCoreAsync(callerId,req,guard,operation,session,ct);
    }

    private async Task<UserDto> CreateCoreAsync(Guid callerId,CreateUserRequest req,AuthRecoveryMutationGuard? guard,
        Guid operation,Guid? session,CancellationToken ct)
    {
        await using var tx=guard is null?null:await _db.Database.BeginTransactionAsync(ct);
        if(guard is not null)
        {
            if(_db.Database.IsNpgsql())await _db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(671021906)",ct);
            else if(!_db.Database.IsSqlite())throw new InvalidOperationException("Unsupported guarded RBAC provider.");
            if(!await AccountLifecycleLock.AcquireAsync(_db,callerId,ct)||
                !await MfaSessionPolicy.Assured(_db,_db.RefreshTokens.AsNoTracking())
                    .AnyAsync(x=>x.UserId==callerId&&x.SessionId==session&&x.ExpiresAt>DateTime.UtcNow&&x.User!.IsActive,ct))
                throw new ForbiddenException("Active administrator required.");
        }
        var caller=guard is null?await _access.GetUserAccessAsync(callerId,ct):await AccessResolver.ReadUserAccessAsync(_db,callerId,ct);
        if(guard is not null&&!caller.HasBypass)throw new ForbiddenException("Guarded account creation requires an administrator.");

        var login = (req.Login ?? "").Trim();
        if (!CredentialPolicy.ValidLogin(login))
            throw new ValidationException("login_format");

        ValidatePassword(req.Password,login);

        if (await _db.Users.AnyAsync(u => u.Login == login, ct))
            throw new ValidationException($"Пользователь '{login}' уже существует.");

        List<Role> roles = new();
        if (req.RoleIds is { Count: > 0 })
        {
            roles = await _db.Roles
                .Where(r => req.RoleIds.Contains(r.Id))
                .ToListAsync(ct);

            if (roles.Count != req.RoleIds.Count)
                throw new ValidationException("Некоторые роли не найдены.");

            foreach (var r in roles)
            {
                if(guard is not null&&(r.IsSystem||r.IsHidden||r.Priority>=caller.MaxPriority))
                    throw new ForbiddenException("Guarded creation does not grant system or equal/higher priority roles.");
                EnsureCanManageRole(caller, r);
            }
        }

        var user = new User
        {
            Id = Guid.NewGuid(),
            Login = login,
            PasswordHash = _hasher.Hash(req.Password),
            Nickname = req.Nickname?.Trim(),
            AvatarUrl = req.AvatarUrl?.Trim(),
            StatusText = req.StatusText?.Trim(),
            IsActive = true,
            CreatedAt = DateTime.UtcNow,
            CreatedByUserId = callerId,
        };

        if(guard is not null&&!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery admission denied.");
        _db.Users.Add(user);
        await _db.SaveChangesAsync(ct);

        for (var i = 0; i < roles.Count; i++)
        {
            _db.UserRoles.Add(new UserRole
            {
                UserId = user.Id,
                RoleId = roles[i].Id,
                AssignedAt = DateTime.UtcNow,
                AssignedByUserId = callerId,
                IsPrimary = i == 0,
            });
        }

        guard?.RecordCommittedMutation(_db,operation,"create-account",0);
        await _db.SaveChangesAsync(ct);
        if(tx is not null)await tx.CommitAsync(ct);
        _access.InvalidateUser(user.Id);
        if(guard is not null&&!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Account creation confirmation unresolved.");

        _log.LogInformation(
            "User created: {Login} by {CallerId} with {RoleCount} role(s).",
            user.Login, callerId, roles.Count);

        return (await GetAsync(user.Id, ct))!;
    }

    public async Task<UserDto?> UpdateAsync(
        Guid callerId, Guid id, UpdateUserRequest req, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct);
        if (user is null) return null;

        EnsureCanManageUser(caller, user);

        if (req.Nickname is not null) user.Nickname = req.Nickname.Trim();
        if (req.AvatarUrl is not null) user.AvatarUrl = req.AvatarUrl.Trim();
        if (req.StatusText is not null) user.StatusText = req.StatusText.Trim();
        user.UpdatedAt = DateTime.UtcNow;

        await _db.SaveChangesAsync(ct);
        return await GetAsync(id, ct);
    }

    public async Task<bool> SetActiveAsync(
        Guid callerId, Guid id, bool active, CancellationToken ct) =>
        (await SetActiveCoreAsync(callerId, id, active, null, Guid.Empty, ct)).Changed;

    /// <summary>Recovery pilot for an authenticated administrator changing a managed account's availability.</summary>
    public Task<(bool Changed, bool AuthorityConfirmed)> SetActiveGuardedAsync(
        Guid callerId, Guid id, bool active, AuthRecoveryMutationGuard guard, Guid operation,
        CancellationToken ct = default)
    {
        ValidateGuardedMutation(id, guard, operation);
        if (callerId == Guid.Empty || callerId == id)
            throw new ForbiddenException("Изменение статуса требует отдельной учётной записи администратора.");
        return SetActiveCoreAsync(callerId, id, active, guard, operation, ct);
    }

    private async Task<(bool Changed, bool AuthorityConfirmed)> SetActiveCoreAsync(
        Guid callerId, Guid id, bool active, AuthRecoveryMutationGuard? guard, Guid operation, CancellationToken ct)
    {
        var caller = guard is null ? await _access.GetUserAccessAsync(callerId, ct) : null;
        await using (var tx = await _db.Database.BeginTransactionAsync(ct))
        {
            if (guard is not null)
                caller = await LockManagedAccountAsync(callerId, id, ct);
            else if (!await AccountLifecycleLock.AcquireAsync(_db, id, ct))
                return (false, false);

            if (caller is null) return (false, false);
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct);
            if (user is null) return (false, false);

            EnsureCanManageUser(caller, user);
            if (guard is not null && !await guard.BeginAsync(operation, ct))
                throw new InvalidOperationException("Recovery mutation admission denied.");

            user.IsActive = active;
            user.UpdatedAt = DateTime.UtcNow;
            var removed = 0;
            if (!active)
            {
                await _db.Set<PasskeyCeremony>().Where(x => x.UserId == id && !x.Consumed)
                    .ExecuteUpdateAsync(s => s.SetProperty(x => x.Consumed, true).SetProperty(x => x.OptionsJson, ""), ct);
                if (_opt.Session.RevokeTokensOnDeactivate ||
                    await MfaSessionPolicy.HasFactorHistoryAsync(_db, id, ct) ||
                    await _db.Set<AccountPasskey>().AnyAsync(x => x.UserId == id, ct))
                {
                    var tokens = await _db.RefreshTokens.Where(t => t.UserId == id).ToListAsync(ct);
                    removed = tokens.Count;
                    _db.RefreshTokens.RemoveRange(tokens);
                }
            }

            var kind = active ? AuthRecoveryMutationGuard.AccountReactivation : AuthRecoveryMutationGuard.AccountDeactivation;
            guard?.RecordCommittedMutation(_db, operation, kind, removed);
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }

        _access.InvalidateUser(id);
        return (true, guard is not null && await guard.CompleteAsync(operation, ct));
    }

    public async Task<bool> ChangePasswordAsync(
        Guid callerId, Guid id, string newPassword, CancellationToken ct) =>
        (await ChangePasswordAdminCoreAsync(callerId, id, newPassword, null, Guid.Empty, ct)).Changed;

    /// <summary>Recovery pilot for a separately authenticated administrator resetting a managed account.</summary>
    public Task<(bool Changed, bool AuthorityConfirmed)> ChangePasswordAdminGuardedAsync(
        Guid callerId, Guid id, string newPassword, AuthRecoveryMutationGuard guard, Guid operation,
        CancellationToken ct = default)
    {
        ValidateGuardedMutation(id, guard, operation);
        if (callerId == Guid.Empty || callerId == id)
            throw new ForbiddenException("Сброс требует отдельной учётной записи администратора.");
        return ChangePasswordAdminCoreAsync(callerId, id, newPassword, guard, operation, ct);
    }

    private async Task<(bool Changed, bool AuthorityConfirmed)> ChangePasswordAdminCoreAsync(
        Guid callerId, Guid id, string newPassword, AuthRecoveryMutationGuard? guard, Guid operation,
        CancellationToken ct)
    {
        var caller = guard is null ? await _access.GetUserAccessAsync(callerId, ct) : null;
        await using (var tx = await _db.Database.BeginTransactionAsync(ct))
        {
            if (guard is not null)
                caller = await LockManagedAccountAsync(callerId, id, ct);
            else if (!await AccountLifecycleLock.AcquireAsync(_db, id, ct))
                return (false, false);

            if (caller is null) return (false, false);
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct);
            if (user is null) return (false, false);
            EnsureCanManageUser(caller, user);
            await SavePasswordChangeAsync(user, newPassword, guard, operation,
                AuthRecoveryMutationGuard.AdministratorPasswordReset, ct);
            await tx.CommitAsync(ct);
        }

        return (true, guard is not null && await guard.CompleteAsync(operation, ct));
    }

    public async Task<bool> ChangePasswordSelfAsync(
        Guid id, string currentPwd, string newPassword, CancellationToken ct) =>
        (await ChangePasswordSelfCoreAsync(id, currentPwd, newPassword, null, Guid.Empty, ct)).Changed;

    /// <summary>Explicit recovery pilot for an authenticated account changing its own password.</summary>
    public Task<(bool Changed, bool AuthorityConfirmed)> ChangePasswordSelfGuardedAsync(
        Guid id, string currentPwd, string newPassword, AuthRecoveryMutationGuard guard, Guid operation,
        CancellationToken ct = default)
    {
        ValidateGuardedMutation(id, guard, operation);
        return ChangePasswordSelfCoreAsync(id, currentPwd, newPassword, guard, operation, ct);
    }

    private void ValidateGuardedMutation(Guid id, AuthRecoveryMutationGuard guard, Guid operation)
    {
        ArgumentNullException.ThrowIfNull(guard);
        if (id == Guid.Empty || operation == Guid.Empty)
            throw new ArgumentException("Account and operation IDs are required.");
        AuthRecoveryMutationGuard.RequireClean(_db);
        if (_db.ChangeTracker.Entries().Any())
            throw new InvalidOperationException("Guarded mutation requires a fresh Auth context.");
    }

    private async Task<(bool Changed, bool AuthorityConfirmed)> ChangePasswordSelfCoreAsync(
        Guid id, string currentPwd, string newPassword, AuthRecoveryMutationGuard? guard, Guid operation,
        CancellationToken ct)
    {
        await using (var tx = await _db.Database.BeginTransactionAsync(ct))
        {
            if (!await AccountLifecycleLock.AcquireAsync(_db, id, ct)) return (false, false);
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct);
            if (user is null) return (false, false);
            if (!_hasher.Verify(currentPwd, user.PasswordHash))
                throw new AuthAuthException("Неверный текущий пароль.");

            await SavePasswordChangeAsync(user, newPassword, guard, operation,
                AuthRecoveryMutationGuard.PasswordChange, ct);
            await tx.CommitAsync(ct);
        }

        return (true, guard is not null && await guard.CompleteAsync(operation, ct));
    }

    private async Task SavePasswordChangeAsync(User user, string newPassword, AuthRecoveryMutationGuard? guard,
        Guid operation, string kind, CancellationToken ct)
    {
        ValidatePassword(newPassword, user.Login);
        var newHash = _hasher.Hash(newPassword);
        if (guard is not null && !await guard.BeginAsync(operation, ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");

        user.PasswordHash = newHash;
        user.UpdatedAt = DateTime.UtcNow;
        await _db.Set<PasskeyCeremony>().Where(x => x.UserId == user.Id && !x.Consumed)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Consumed, true).SetProperty(x => x.OptionsJson, ""), ct);

        var removed = 0;
        if (_opt.Session.RevokeTokensOnPasswordChange ||
            await MfaSessionPolicy.HasFactorHistoryAsync(_db, user.Id, ct) ||
            await _db.Set<AccountPasskey>().AnyAsync(x => x.UserId == user.Id, ct))
        {
            var tokens = await _db.RefreshTokens.Where(t => t.UserId == user.Id).ToListAsync(ct);
            removed = tokens.Count;
            _db.RefreshTokens.RemoveRange(tokens);
        }

        guard?.RecordCommittedMutation(_db, operation, kind, removed);
        await _db.SaveChangesAsync(ct);
    }

    private async Task<UserAccessSnapshot?> LockManagedAccountAsync(Guid callerId, Guid id, CancellationToken ct)
    {
        // Acquire account locks in the same order across guarded administrative operations.
        var (first, second) = callerId.CompareTo(id) < 0 ? (callerId, id) : (id, callerId);
        if (!await AccountLifecycleLock.AcquireAsync(_db, first, ct) ||
            !await AccountLifecycleLock.AcquireAsync(_db, second, ct))
            return null;
        if (!await _db.Users.AnyAsync(x => x.Id == callerId && x.IsActive, ct))
            throw new ForbiddenException("Учётная запись администратора отключена.");
        return await AccessResolver.ReadUserAccessAsync(_db, callerId, ct);
    }

    private static void EnsureCanManageUser(UserAccessSnapshot caller, User target)
    {
        if (caller.HasBypass) return;
        if (caller.UserId == target.Id) return;
        if (target.CreatedByUserId == caller.UserId) return;

        throw new ForbiddenException(
            "Недостаточно прав для управления этим пользователем.");
    }

    private static void EnsureCanManageRole(UserAccessSnapshot caller, Role role)
    {
        if (caller.HasBypass) return;

        if (role.IsSystem)
            throw new ForbiddenException("Системную роль нельзя назначать.");

        if (role.Priority >= caller.MaxPriority)
            throw new ForbiddenException(
                "Нельзя назначать роль с приоритетом ≥ своего.");
    }

    /// <summary>Apply the same policy as public signup and bootstrap provisioning.</summary>
    private void ValidatePassword(string password,string login)
    {
        var error=CredentialPolicy.PasswordError(password,login,_opt.PasswordPolicy);
        if(error is not null)throw new ValidationException(error);
    }
}
