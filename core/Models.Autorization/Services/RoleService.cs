using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Models.Autorization.Contracts.Requests;
using Models.Autorization.Contracts.Responses;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Internal;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

public sealed class RoleService : IRoleService
{
    private readonly AuthDbContext _db;
    private readonly IAccessResolver _access;
    private readonly ILogger<RoleService> _log;

    public RoleService(AuthDbContext db, IAccessResolver access, ILogger<RoleService> log)
    {
        _db = db;
        _access = access;
        _log = log;
    }

    public async Task<List<RoleDto>> ListAsync(
        Guid callerId, bool includeHidden, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var q = _db.Roles.AsNoTracking()
            .Include(r => r.RolePermissions).ThenInclude(rp => rp.Permission)
            .ThenInclude(p => p.Tools)
            .AsQueryable();

        if (!includeHidden) q = q.Where(r => !r.IsHidden);

        if (!caller.HasBypass)
            q = q.Where(r => !r.IsSystem || !r.IsHidden);

        var list = await q
            .OrderByDescending(r => r.Priority)
            .ThenBy(r => r.DisplayName)
            .ToListAsync(ct);

        return list.Select(ToDto).ToList();
    }

    public async Task<RoleDto?> GetAsync(Guid callerId, int roleId, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var r = await _db.Roles.AsNoTracking()
            .Include(x => x.RolePermissions).ThenInclude(rp => rp.Permission)
            .ThenInclude(p => p.Tools)
            .FirstOrDefaultAsync(x => x.Id == roleId, ct);

        if (r is null) return null;

        if (r.IsHidden && r.IsSystem && !caller.HasBypass)
            return null;

        return ToDto(r);
    }

    public async Task<RoleDto> CreateAsync(
        Guid callerId, CreateRoleRequest req, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var code = (req.Code ?? "").Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(code))
            throw new ValidationException("Код роли обязателен.");

        if (await _db.Roles.AnyAsync(r => r.Code == code, ct))
            throw new ValidationException($"Роль '{code}' уже существует.");

        if (req.Priority >= caller.MaxPriority && !caller.HasBypass)
            throw new ForbiddenException(
                "Нельзя создать роль с приоритетом ≥ своего.");

        var role = new Role
        {
            Code = code,
            DisplayName = req.DisplayName?.Trim() ?? code,
            Description = req.Description?.Trim(),
            IsSystem = false,
            IsHidden = req.IsHidden,
            Priority = req.Priority,
            CreatedAt = DateTime.UtcNow,
            CreatedByUserId = callerId,
        };

        _db.Roles.Add(role);
        await _db.SaveChangesAsync(ct);

        if (req.PermissionIds is { Count: > 0 })
            await ReplacePermissionsAsync(callerId, role.Id, req.PermissionIds, ct);

        _access.Invalidate();

        _log.LogInformation("Role created: {Code} by {CallerId}", role.Code, callerId);

        return (await GetAsync(callerId, role.Id, ct))!;
    }

    public async Task<RoleDto?> UpdateAsync(
        Guid callerId, int roleId, UpdateRoleRequest req, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var role = await _db.Roles.FirstOrDefaultAsync(r => r.Id == roleId, ct);
        if (role is null) return null;

        if (role.IsSystem && !caller.HasBypass)
            throw new ForbiddenException("Системную роль нельзя изменять.");

        if (!caller.HasBypass && role.Priority >= caller.MaxPriority)
            throw new ForbiddenException("Нельзя изменять роль с приоритетом ≥ своего.");

        if (req.DisplayName is not null) role.DisplayName = req.DisplayName.Trim();
        if (req.Description is not null) role.Description = req.Description.Trim();
        if (req.IsHidden is not null) role.IsHidden = req.IsHidden.Value;

        if (req.Priority is not null)
        {
            if (!caller.HasBypass && req.Priority.Value >= caller.MaxPriority)
                throw new ForbiddenException("Нельзя установить приоритет ≥ своего.");
            role.Priority = req.Priority.Value;
        }

        await _db.SaveChangesAsync(ct);
        _access.Invalidate();

        return await GetAsync(callerId, roleId, ct);
    }

    public async Task<bool> DeleteAsync(Guid callerId, int roleId, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var role = await _db.Roles.FirstOrDefaultAsync(r => r.Id == roleId, ct);
        if (role is null) return false;

        if (role.IsSystem)
            throw new ForbiddenException("Системную роль нельзя удалить.");

        if (!caller.HasBypass && role.Priority >= caller.MaxPriority)
            throw new ForbiddenException("Нельзя удалить роль с приоритетом ≥ своего.");

        _db.Roles.Remove(role);
        await _db.SaveChangesAsync(ct);
        _access.Invalidate();

        _log.LogInformation("Role deleted: {Code} by {CallerId}", role.Code, callerId);
        return true;
    }

    public async Task<RoleDto?> ReplacePermissionsAsync(
        Guid callerId, int roleId, IEnumerable<int> permissionIds, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var role = await _db.Roles
            .Include(r => r.RolePermissions)
            .FirstOrDefaultAsync(r => r.Id == roleId, ct);

        if (role is null) return null;

        if (role.IsSystem && !caller.HasBypass)
            throw new ForbiddenException("Права системной роли нельзя менять.");

        if (!caller.HasBypass && role.Priority >= caller.MaxPriority)
            throw new ForbiddenException("Нельзя менять роль с приоритетом ≥ своего.");

        var ids = permissionIds.Distinct().ToHashSet();

        var perms = await _db.Permissions
            .Where(p => ids.Contains(p.Id))
            .ToListAsync(ct);

        if (perms.Count != ids.Count)
            throw new ValidationException("Некоторые права не найдены.");

        if (!caller.HasBypass)
        {
            foreach (var p in perms)
            {
                if (!caller.PermissionIds.Contains(p.Id))
                    throw new ForbiddenException(
                        $"Нельзя выдать право '{p.Code}', которого у вас нет.");
                if (p.IsSystem)
                    throw new ForbiddenException(
                        $"Системное право '{p.Code}' можно выдать только с bypass.");
            }
        }

        var valid = perms.Select(p => p.Id).ToHashSet();
        var current = role.RolePermissions.Select(rp => rp.PermissionId).ToHashSet();

        var toRemove = role.RolePermissions
            .Where(rp => !valid.Contains(rp.PermissionId))
            .ToList();
        foreach (var rp in toRemove) _db.RolePermissions.Remove(rp);

        foreach (var pid in valid.Except(current))
            _db.RolePermissions.Add(new RolePermission
            {
                RoleId = roleId,
                PermissionId = pid,
                AssignedAt = DateTime.UtcNow,
                AssignedByUserId = callerId,
            });

        await _db.SaveChangesAsync(ct);
        _access.Invalidate();

        return await GetAsync(callerId, roleId, ct);
    }

    public async Task<List<UserRoleDto>> GetUserRolesAsync(
        Guid userId, CancellationToken ct)
    {
        return await _db.UserRoles.AsNoTracking()
            .Where(ur => ur.UserId == userId)
            .Include(ur => ur.Role)
            .OrderByDescending(ur => ur.Role.Priority)
            .Select(ur => new UserRoleDto
            {
                RoleId = ur.RoleId,
                Code = ur.Role.Code,
                DisplayName = ur.Role.DisplayName,
                IsPrimary = ur.IsPrimary,
                AssignedAt = ur.AssignedAt,
            })
            .ToListAsync(ct);
    }

    public async Task<UserRoleDto?> AssignRoleAsync(
        Guid callerId, Guid userId, int roleId, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct);
        if (user is null) return null;

        var role = await _db.Roles.FirstOrDefaultAsync(r => r.Id == roleId, ct);
        if (role is null) return null;

        if (role.IsSystem && !caller.HasBypass)
            throw new ForbiddenException("Системную роль нельзя назначать.");

        if (!caller.HasBypass && role.Priority >= caller.MaxPriority)
            throw new ForbiddenException(
                "Нельзя назначить роль с приоритетом ≥ своего.");

        var targetAccess = await _access.GetUserAccessAsync(userId, ct);
        if (!caller.HasBypass && targetAccess.MaxPriority >= caller.MaxPriority)
            throw new ForbiddenException(
                "Нельзя управлять ролью пользователя выше вас.");

        var existing = await _db.UserRoles
            .FirstOrDefaultAsync(ur => ur.UserId == userId && ur.RoleId == roleId, ct);

        if (existing is null)
        {
            existing = new UserRole
            {
                UserId = userId,
                RoleId = roleId,
                AssignedAt = DateTime.UtcNow,
                AssignedByUserId = callerId,
            };
            _db.UserRoles.Add(existing);
            await _db.SaveChangesAsync(ct);
            _access.InvalidateUser(userId);
        }

        return new UserRoleDto
        {
            RoleId = role.Id,
            Code = role.Code,
            DisplayName = role.DisplayName,
            IsPrimary = existing.IsPrimary,
            AssignedAt = existing.AssignedAt,
        };
    }

    public async Task<bool> UnassignRoleAsync(
        Guid callerId, Guid userId, int roleId, CancellationToken ct)
    {
        var caller = await _access.GetUserAccessAsync(callerId, ct);

        var ur = await _db.UserRoles
            .Include(x => x.Role)
            .FirstOrDefaultAsync(x => x.UserId == userId && x.RoleId == roleId, ct);

        if (ur is null) return false;

        if (ur.IsPrimary)
            throw new ValidationException("Нельзя снять основную роль пользователя.");

        if (ur.Role.IsSystem && !caller.HasBypass)
            throw new ForbiddenException("Нельзя снять системную роль.");

        if (!caller.HasBypass && ur.Role.Priority >= caller.MaxPriority)
            throw new ForbiddenException(
                "Нельзя снять роль с приоритетом ≥ своего.");

        _db.UserRoles.Remove(ur);
        await _db.SaveChangesAsync(ct);
        _access.InvalidateUser(userId);
        return true;
    }

    /// <summary>Conservative recovery pilot: a separately authenticated active bypass
    /// administrator may remove a non-primary, non-system role. No new public endpoint.
    /// Caller authentication and tool authorization remain upstream responsibilities.</summary>
    public Task<(bool Changed,bool AuthorityConfirmed)> UnassignRoleGuardedAsync(
        Guid callerId,Guid userId,int roleId,AuthRecoveryMutationGuard guard,Guid operation,
        CancellationToken ct=default)=>ChangeAssignmentGuardedAsync(callerId,userId,roleId,false,guard,operation,ct);

    /// <summary>Internal conservative pilot: ordinary non-hidden, non-system role assignment.
    /// No system permissions or bypass grants, no self assignment, no inactive target.</summary>
    public Task<(bool Changed,bool AuthorityConfirmed)> AssignRoleGuardedAsync(
        Guid callerId,Guid userId,int roleId,AuthRecoveryMutationGuard guard,Guid operation,
        CancellationToken ct=default)=>ChangeAssignmentGuardedAsync(callerId,userId,roleId,true,guard,operation,ct);

    private async Task<(bool Changed,bool AuthorityConfirmed)> ChangeAssignmentGuardedAsync(
        Guid callerId,Guid userId,int roleId,bool assign,AuthRecoveryMutationGuard guard,Guid operation,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(guard);
        if(callerId==Guid.Empty||userId==Guid.Empty||callerId==userId||roleId<=0||operation==Guid.Empty)
            throw new ForbiddenException("Требуется отдельная учётная запись администратора.");
        AuthRecoveryMutationGuard.RequireClean(_db);
        if(_db.ChangeTracker.Entries().Any())
            throw new InvalidOperationException("Guarded role mutation requires a fresh Auth context.");
        await using(var tx=await _db.Database.BeginTransactionAsync(ct))
        {
            await LockGuardedRbacAsync(ct);
            var (first,second)=callerId.CompareTo(userId)<0?(callerId,userId):(userId,callerId);
            if(!await AccountLifecycleLock.AcquireAsync(_db,first,ct)||
                !await AccountLifecycleLock.AcquireAsync(_db,second,ct))return (false,false);
            var caller=await AccessResolver.ReadUserAccessAsync(_db,callerId,ct);
            if(!caller.HasBypass||!await _db.Users.AnyAsync(x=>x.Id==callerId&&x.IsActive,ct))
                throw new ForbiddenException("Пилот требует действующих полномочий bypass.");
            var assignment=await _db.UserRoles.Include(x=>x.Role)
                .SingleOrDefaultAsync(x=>x.UserId==userId&&x.RoleId==roleId,ct);
            if(assign)
            {
                if(!await _db.Users.AnyAsync(x=>x.Id==userId&&x.IsActive,ct))
                    throw new ForbiddenException("Нельзя назначать роль отключённой учётной записи.");
                var role=await _db.Roles.AsNoTracking().Include(x=>x.RolePermissions).ThenInclude(x=>x.Permission)
                    .SingleOrDefaultAsync(x=>x.Id==roleId,ct);
                if(role is null)return (false,false);
                if(role.IsSystem||role.IsHidden||role.RolePermissions.Any(x=>x.Permission.IsSystem||
                    string.Equals(x.Permission.Code,"system.bypass",StringComparison.OrdinalIgnoreCase)))
                    throw new ForbiddenException("Пилот не назначает системные, скрытые или привилегированные роли.");
                if(assignment is not null)return (false,false);
            }
            else
            {
                if(assignment is null)return (false,false);
                if(assignment.IsPrimary||assignment.Role.IsSystem)
                    throw new ForbiddenException("Пилот не снимает основную или системную роль.");
            }
            if(!await guard.BeginAsync(operation,ct))
                throw new InvalidOperationException("Recovery mutation admission denied.");
            if(assign)
                _db.UserRoles.Add(new UserRole{UserId=userId,RoleId=roleId,IsPrimary=false,
                    AssignedAt=DateTime.UtcNow,AssignedByUserId=callerId});
            else
                _db.UserRoles.Remove(assignment!);
            var removed=await _db.RefreshTokens.Where(x=>x.UserId==userId).ExecuteDeleteAsync(ct);
            await _db.Set<PasskeyCeremony>().Where(x=>x.UserId==userId&&!x.Consumed)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
            guard.RecordCommittedMutation(_db,operation,assign?AuthRecoveryMutationGuard.RoleAssignment:AuthRecoveryMutationGuard.RoleUnassignment,removed);
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        _access.InvalidateUser(userId);
        return (true,await guard.CompleteAsync(operation,ct));
    }

    // Global guarded RBAC transaction order: RBAC barrier, then account locks in Guid order.
    // SQLite serializes writers; PostgreSQL uses a transaction-scoped advisory lock.
    // Legacy APIs do not participate yet: this is not a production-wide lock.
    private async Task LockGuardedRbacAsync(CancellationToken ct)
    {
        if(_db.Database.IsNpgsql())
            await _db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(671021906)",ct);
        else if(!_db.Database.IsSqlite())
            throw new InvalidOperationException("Unsupported guarded RBAC provider.");
    }

    /// <summary>Internal conservative pilot for replacing ordinary role permissions.
    /// No system/hidden role, system or bypass permission, self-affecting mutation or public endpoint.
    /// Caller is already authenticated and authorized for this tool by the trusted upstream.</summary>
    public async Task<(bool Changed,bool AuthorityConfirmed)> ReplacePermissionsGuardedAsync(
        Guid callerId,int roleId,IEnumerable<int> permissionIds,AuthRecoveryMutationGuard guard,Guid operation,
        CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(guard);
        ArgumentNullException.ThrowIfNull(permissionIds);
        if(callerId==Guid.Empty||roleId<=0||operation==Guid.Empty)
            throw new ForbiddenException("Требуется действующий администратор.");
        AuthRecoveryMutationGuard.RequireClean(_db);
        if(_db.ChangeTracker.Entries().Any())throw new InvalidOperationException("Guarded role mutation requires a fresh Auth context.");
        const int limit=256;
        var ids=permissionIds.Take(limit+1).ToArray();
        if(ids.Length>limit||ids.Any(x=>x<=0)||ids.Distinct().Count()!=ids.Length)
            throw new ValidationException("Некорректный список разрешений.");
        await using(var tx=await _db.Database.BeginTransactionAsync(ct))
        {
            await LockGuardedRbacAsync(ct);
            var members=await _db.UserRoles.AsNoTracking().Where(x=>x.RoleId==roleId)
                .Select(x=>x.UserId).Distinct().Take(limit+1).ToListAsync(ct);
            if(members.Count>limit)throw new ValidationException("Слишком много участников для пилотной операции.");
            if(members.Contains(callerId))throw new ForbiddenException("Пилот не изменяет собственные полномочия.");
            foreach(var account in members.Append(callerId).Distinct().OrderBy(x=>x))
                if(!await AccountLifecycleLock.AcquireAsync(_db,account,ct))
                    throw new InvalidOperationException("Role member changed during guarded operation.");
            var caller=await AccessResolver.ReadUserAccessAsync(_db,callerId,ct);
            if(!caller.HasBypass||!await _db.Users.AnyAsync(x=>x.Id==callerId&&x.IsActive,ct))
                throw new ForbiddenException("Пилот требует действующих полномочий bypass.");
            var role=await _db.Roles.Include(x=>x.RolePermissions).ThenInclude(x=>x.Permission)
                .SingleOrDefaultAsync(x=>x.Id==roleId,ct);
            if(role is null)return (false,false);
            if(role.IsSystem||role.IsHidden||role.RolePermissions.Any(x=>x.Permission.IsSystem||
                string.Equals(x.Permission.Code,"system.bypass",StringComparison.OrdinalIgnoreCase)))
                throw new ForbiddenException("Пилот не изменяет системные или привилегированные роли.");
            var permissions=await _db.Permissions.AsNoTracking().Where(x=>ids.Contains(x.Id)).ToListAsync(ct);
            if(permissions.Count!=ids.Length)throw new ValidationException("Некоторые права не найдены.");
            if(permissions.Any(x=>x.IsSystem||string.Equals(x.Code,"system.bypass",StringComparison.OrdinalIgnoreCase)))
                throw new ForbiddenException("Пилот не назначает системные разрешения.");
            var current=role.RolePermissions.Select(x=>x.PermissionId).ToHashSet();
            if(current.SetEquals(ids))return (false,false);
            // Re-read membership after account locks. Detect unexpected legacy writers before admission,
            // but only the shared barrier guarantees serialization among participating writers.
            var rechecked=await _db.UserRoles.AsNoTracking().Where(x=>x.RoleId==roleId)
                .Select(x=>x.UserId).Distinct().Take(limit+1).ToListAsync(ct);
            if(!members.ToHashSet().SetEquals(rechecked))throw new InvalidOperationException("Role membership changed.");
            if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery mutation admission denied.");
            _db.RolePermissions.RemoveRange(role.RolePermissions.Where(x=>!ids.Contains(x.PermissionId)).ToArray());
            foreach(var id in ids.Where(x=>!current.Contains(x)))
                _db.RolePermissions.Add(new RolePermission{RoleId=roleId,PermissionId=id,AssignedByUserId=callerId,AssignedAt=DateTime.UtcNow});
            var removed=await _db.RefreshTokens.Where(x=>members.Contains(x.UserId)).ExecuteDeleteAsync(ct);
            await _db.Set<PasskeyCeremony>().Where(x=>members.Contains(x.UserId)&&!x.Consumed)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
            guard.RecordCommittedMutation(_db,operation,AuthRecoveryMutationGuard.RolePermissionsReplacement,removed);
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        // All cached role permission snapshots on this process must be invalidated.
        _access.Invalidate();
        return (true,await guard.CompleteAsync(operation,ct));
    }

    /// <summary>Internal pilot: modify an ordinary role without changing its code or visibility.
    /// Priority must remain below the active administrator. No public endpoint.</summary>
    public Task<(bool Changed,bool AuthorityConfirmed)> UpdateRoleGuardedAsync(
        Guid callerId,int roleId,UpdateRoleRequest request,AuthRecoveryMutationGuard guard,Guid operation,
        CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(request);
        if(request.IsHidden is not null)throw new ForbiddenException("Пилот не изменяет видимость роли.");
        var name=request.DisplayName?.Trim();var description=request.Description?.Trim();var priority=request.Priority;
        if(name is {Length:0 or >200}||description is {Length:>1000}||priority is <0)
            throw new ValidationException("Некорректное определение роли.");
        return ChangeRoleDefinitionGuardedAsync(callerId,roleId,false,name,description,priority,guard,operation,ct);
    }

    /// <summary>Internal pilot: delete an ordinary role, never a primary assignment.</summary>
    public Task<(bool Changed,bool AuthorityConfirmed)> DeleteRoleGuardedAsync(
        Guid callerId,int roleId,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)=>
        ChangeRoleDefinitionGuardedAsync(callerId,roleId,true,null,null,null,guard,operation,ct);

    private async Task<(bool Changed,bool AuthorityConfirmed)> ChangeRoleDefinitionGuardedAsync(
        Guid callerId,int roleId,bool delete,string? name,string? description,int? priority,
        AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(guard);
        if(callerId==Guid.Empty||roleId<=0||operation==Guid.Empty)
            throw new ForbiddenException("Требуется действующий администратор.");
        AuthRecoveryMutationGuard.RequireClean(_db);
        if(_db.ChangeTracker.Entries().Any())throw new InvalidOperationException("Guarded role mutation requires a fresh Auth context.");
        const int limit=256;
        await using(var tx=await _db.Database.BeginTransactionAsync(ct))
        {
            await LockGuardedRbacAsync(ct);
            var members=await _db.UserRoles.AsNoTracking().Where(x=>x.RoleId==roleId)
                .Select(x=>x.UserId).Distinct().Take(limit+1).ToListAsync(ct);
            if(members.Count>limit)throw new ValidationException("Слишком много участников для пилотной операции.");
            if(members.Contains(callerId))throw new ForbiddenException("Пилот не изменяет собственные полномочия.");
            foreach(var account in members.Append(callerId).Distinct().OrderBy(x=>x))
                if(!await AccountLifecycleLock.AcquireAsync(_db,account,ct))
                    throw new InvalidOperationException("Role member changed during guarded operation.");
            var caller=await AccessResolver.ReadUserAccessAsync(_db,callerId,ct);
            if(!caller.HasBypass||!await _db.Users.AnyAsync(x=>x.Id==callerId&&x.IsActive,ct))
                throw new ForbiddenException("Пилот требует действующих полномочий bypass.");
            var role=await _db.Roles.Include(x=>x.RolePermissions).ThenInclude(x=>x.Permission)
                .SingleOrDefaultAsync(x=>x.Id==roleId,ct);
            if(role is null)return (false,false);
            if(role.IsSystem||role.IsHidden||role.Priority>=caller.MaxPriority||
                (priority.HasValue&&priority.Value>=caller.MaxPriority)||
                role.RolePermissions.Any(x=>x.Permission.IsSystem||
                    string.Equals(x.Permission.Code,"system.bypass",StringComparison.OrdinalIgnoreCase)))
                throw new ForbiddenException("Пилот не изменяет системные или привилегированные роли.");
            var assignments=await _db.UserRoles.Where(x=>x.RoleId==roleId).Take(limit+1).ToListAsync(ct);
            if(!members.ToHashSet().SetEquals(assignments.Select(x=>x.UserId)))
                throw new InvalidOperationException("Role membership changed.");
            if(delete&&assignments.Any(x=>x.IsPrimary))
                throw new ForbiddenException("Пилот не удаляет роль с основным назначением.");
            if(!delete&&(name is null||name==role.DisplayName)&&(description is null||description==role.Description)&&
                (!priority.HasValue||priority.Value==role.Priority))return (false,false);
            if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery mutation admission denied.");
            if(delete)
            {
                _db.UserRoles.RemoveRange(assignments);
                _db.RolePermissions.RemoveRange(role.RolePermissions);
                _db.Roles.Remove(role);
            }
            else
            {
                if(name is not null)role.DisplayName=name;
                if(description is not null)role.Description=description;
                if(priority.HasValue)role.Priority=priority.Value;
            }
            var removed=await _db.RefreshTokens.Where(x=>members.Contains(x.UserId)).ExecuteDeleteAsync(ct);
            await _db.Set<PasskeyCeremony>().Where(x=>members.Contains(x.UserId)&&!x.Consumed)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
            guard.RecordCommittedMutation(_db,operation,delete?AuthRecoveryMutationGuard.RoleDeletion:AuthRecoveryMutationGuard.RoleDefinitionUpdate,removed);
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        _access.Invalidate();
        return (true,await guard.CompleteAsync(operation,ct));
    }

    /// <summary>Internal pilot: create an ordinary unassigned role with validated initial permissions.
    /// No grant to any account, no hidden/system role, no public endpoint.</summary>
    public async Task<(int RoleId,bool AuthorityConfirmed)> CreateRoleGuardedAsync(
        Guid callerId,CreateRoleRequest request,AuthRecoveryMutationGuard guard,Guid operation,
        CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(guard);
        if(callerId==Guid.Empty||operation==Guid.Empty||request.IsHidden)
            throw new ForbiddenException("Требуется действующий администратор; скрытые роли запрещены.");
        AuthRecoveryMutationGuard.RequireClean(_db);
        if(_db.ChangeTracker.Entries().Any())throw new InvalidOperationException("Guarded role mutation requires a fresh Auth context.");
        var code=(request.Code??"").Trim().ToLowerInvariant();
        var name=(request.DisplayName??"").Trim();
        var description=request.Description?.Trim();
        var priority=request.Priority;
        var ids=request.PermissionIds?.Take(257).ToArray()??[];
        if(code.Length is <1 or >100||!System.Text.RegularExpressions.Regex.IsMatch(code,@"\A[a-z0-9][a-z0-9_.-]*\z")||
            name.Length is <1 or >200||description is {Length:>1000}||priority<0||
            ids.Length>256||ids.Any(x=>x<=0)||ids.Distinct().Count()!=ids.Length)
            throw new ValidationException("Некорректное определение роли.");
        if(code=="system"||code.StartsWith("system.",StringComparison.Ordinal)||
            code.StartsWith("system-",StringComparison.Ordinal)||code.StartsWith("system_",StringComparison.Ordinal))
            throw new ForbiddenException("Зарезервированный код роли.");
        int roleId;
        await using(var tx=await _db.Database.BeginTransactionAsync(ct))
        {
            await LockGuardedRbacAsync(ct);
            if(!await AccountLifecycleLock.AcquireAsync(_db,callerId,ct))
                throw new ForbiddenException("Администратор не найден.");
            var caller=await AccessResolver.ReadUserAccessAsync(_db,callerId,ct);
            if(!caller.HasBypass||!await _db.Users.AnyAsync(x=>x.Id==callerId&&x.IsActive,ct)||priority>=caller.MaxPriority)
                throw new ForbiddenException("Недостаточно полномочий для создания роли.");
            if(await _db.Roles.AnyAsync(x=>x.Code.ToLower()==code,ct))
                throw new ValidationException("Код роли уже используется.");
            var permissions=await _db.Permissions.AsNoTracking().Where(x=>ids.Contains(x.Id)).ToListAsync(ct);
            if(permissions.Count!=ids.Length)throw new ValidationException("Некоторые права не найдены.");
            if(permissions.Any(x=>x.IsSystem||string.Equals(x.Code,"system.bypass",StringComparison.OrdinalIgnoreCase)))
                throw new ForbiddenException("Пилот не назначает системные разрешения.");
            if(!await guard.BeginAsync(operation,ct))throw new InvalidOperationException("Recovery mutation admission denied.");
            var role=new Role{Code=code,DisplayName=name,Description=description,Priority=priority,
                IsSystem=false,IsHidden=false,CreatedAt=DateTime.UtcNow,CreatedByUserId=callerId};
            foreach(var id in ids)
                role.RolePermissions.Add(new RolePermission{PermissionId=id,AssignedByUserId=callerId,AssignedAt=DateTime.UtcNow});
            _db.Roles.Add(role);
            guard.RecordCommittedMutation(_db,operation,AuthRecoveryMutationGuard.RoleCreation,0);
            await _db.SaveChangesAsync(ct);
            roleId=role.Id;
            await tx.CommitAsync(ct);
        }
        _access.Invalidate();
        return (roleId,await guard.CompleteAsync(operation,ct));
    }

    private static RoleDto ToDto(Role r) => new()
    {
        Id = r.Id,
        Code = r.Code,
        DisplayName = r.DisplayName,
        Description = r.Description,
        IsSystem = r.IsSystem,
        IsHidden = r.IsHidden,
        Priority = r.Priority,
        CreatedAt = r.CreatedAt,
        Permissions = r.RolePermissions
            .Select(rp => new PermissionDto
            {
                Id = rp.Permission.Id,
                Code = rp.Permission.Code,
                DisplayName = rp.Permission.DisplayName,
                Description = rp.Permission.Description,
                Category = rp.Permission.Category,
                SortOrder = rp.Permission.SortOrder,
                IsSystem = rp.Permission.IsSystem,
                ControllerName = rp.Permission.ControllerName,
                Tools = rp.Permission.Tools
                    .Select(t => new ToolDto
                    {
                        Id = t.Id,
                        Code = t.Code,
                        DisplayName = t.DisplayName,
                        Description = t.Description,
                        HttpMethod = t.HttpMethod,
                        PathTemplate = t.PathTemplate,
                        PermissionId = t.PermissionId,
                        IsEnabled = t.IsEnabled,
                        IsPublic = t.IsPublic,
                    })
                    .OrderBy(t => t.Code)
                    .ToList(),
            })
            .OrderBy(p => p.Category)
            .ThenBy(p => p.SortOrder)
            .ThenBy(p => p.Code)
            .ToList(),
    };
}