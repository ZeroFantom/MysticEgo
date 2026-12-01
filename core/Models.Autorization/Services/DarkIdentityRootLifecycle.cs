using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Internal root lifecycle pilot, not a public recovery endpoint.
/// Replacement requires offline hardware-provenance approval, surviving root signature
/// and new key possession. Revocation also requires the surviving root.
/// No candidate, Ring, password or review receipt can authorize these actions.</summary>
public sealed class DarkIdentityRootLifecycle(AuthDbContext db,RSA provisionerPublicKey,string realm)
{
    public sealed record Change(Guid Id,Guid Owner,string Realm,string Action,string TargetKind,
        Guid TargetGeneration,string TargetFingerprint,bool TargetRevoked,
        Guid AuthorizerGeneration,string AuthorizerFingerprint,string? ReplacementPublicKey,
        long IssuedUnix,long ExpiresUnix);
    public const string Protocol="mysticego.darkidentity.root-lifecycle.v1";
    private static bool Fingerprint(string? value)=>value is {Length:64}&&
        value.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    public static byte[] Payload(Change change)
    {
        var replacement="-";
        if(change.Action=="replace"&&!DarkIdentityProof.CanonicalKey(change.ReplacementPublicKey,out replacement))
            throw new ArgumentException("Invalid replacement key");
        return Encoding.UTF8.GetBytes(string.Join("\n",Protocol,change.Id.ToString("D"),
            change.Owner.ToString("D"),change.Realm,change.Action,change.TargetKind,
            change.TargetGeneration.ToString("D"),change.TargetFingerprint,change.TargetRevoked?"1":"0",
            change.AuthorizerGeneration.ToString("D"),change.AuthorizerFingerprint,replacement,
            change.IssuedUnix.ToString(CultureInfo.InvariantCulture),change.ExpiresUnix.ToString(CultureInfo.InvariantCulture)));
    }
    public static byte[] Proof(Change change,string role)
    {
        if(role is not ("surviving-root" or "replacement-root"))throw new ArgumentException("Invalid lifecycle proof role");
        return Encoding.UTF8.GetBytes(string.Join("\n",Protocol+".possession",role,
            Convert.ToHexString(SHA256.HashData(Payload(change))).ToLowerInvariant()));
    }
    public async Task<bool> ApplyAsync(Change change,string? approval,string? survivingProof,string? replacementProof,
        DateTimeOffset now,CancellationToken ct)
        =>await ApplyCoreAsync(change,approval,survivingProof,replacementProof,now,null,ct);

    public Task<bool> ApplyGuardedAsync(Change change,string? approval,string? survivingProof,string? replacementProof,
        DateTimeOffset now,AuthRecoveryMutationGuard guard,CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(guard);
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(db.ChangeTracker.Entries().Any())throw new InvalidOperationException("Fresh guarded root context required.");
        return ApplyCoreAsync(change,approval,survivingProof,replacementProof,now,guard,ct);
    }

    private async Task<bool> ApplyCoreAsync(Change change,string? approval,string? survivingProof,string? replacementProof,
        DateTimeOffset now,AuthRecoveryMutationGuard? guard,CancellationToken ct)
    {
        if(change.Id==Guid.Empty||change.Owner==Guid.Empty||
           !DarkIdentityProof.ValidRealm(realm)||change.Realm!=realm||
           change.Action is not ("revoke" or "replace")||change.TargetKind is not ("mobile" or "darkcard")||
           change.TargetGeneration==Guid.Empty||change.AuthorizerGeneration==Guid.Empty||
           !Fingerprint(change.TargetFingerprint)||!Fingerprint(change.AuthorizerFingerprint)||
           change.TargetFingerprint==change.AuthorizerFingerprint||
           provisionerPublicKey.KeySize<2048||approval is not {Length:>0 and <=2048})return false;
        string? replacement=null;
        if(change.Action=="replace")
        {
            if(!DarkIdentityProof.CanonicalKey(change.ReplacementPublicKey,out replacement)||
               replacement==change.TargetFingerprint||replacement==change.AuthorizerFingerprint)return false;
        }
        else if(change.TargetRevoked||change.ReplacementPublicKey is not null||replacementProof is not null)return false;
        var unix=now.ToUnixTimeSeconds();
        if(change.IssuedUnix<unix-120||change.IssuedUnix>unix||change.ExpiresUnix<=unix||
            change.ExpiresUnix>change.IssuedUnix+120)return false;
        try
        {
            var bytes=Convert.FromBase64String(approval);
            if(Convert.ToBase64String(bytes)!=approval||
               !provisionerPublicKey.VerifyData(Payload(change),bytes,HashAlgorithmName.SHA256,RSASignaturePadding.Pss))
                return false;
        }
        catch(Exception ex) when(ex is CryptographicException or FormatException or ArgumentException){return false;}
        if(replacement is not null&&!DarkIdentityProof.Verify(change.ReplacementPublicKey!,Proof(change,"replacement-root"),replacementProof))
            return false;

        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,change.Owner,ct)||
           !await db.Users.AnyAsync(x=>x.Id==change.Owner&&x.IsActive,ct))return false;
        var roots=db.Set<DarkIdentityRootKey>();
        var target=await roots.AsNoTracking().SingleOrDefaultAsync(x=>x.UserId==change.Owner&&x.Realm==realm&&
            x.Kind==change.TargetKind&&x.ProvisioningId==change.TargetGeneration&&x.Fingerprint==change.TargetFingerprint,ct);
        var otherKind=change.TargetKind=="mobile"?"darkcard":"mobile";
        var survivor=await roots.AsNoTracking().SingleOrDefaultAsync(x=>x.UserId==change.Owner&&x.Realm==realm&&
            x.Kind==otherKind&&x.ProvisioningId==change.AuthorizerGeneration&&x.Fingerprint==change.AuthorizerFingerprint&&x.RevokedUtc==null,ct);
        if(target is null||survivor is null||target.RevokedUtc.HasValue!=change.TargetRevoked||
            !DarkIdentityProof.CanonicalKey(survivor.PublicKey,out var survivorFingerprint)||
            survivorFingerprint!=survivor.Fingerprint||
            !DarkIdentityProof.Verify(survivor.PublicKey,Proof(change,"surviving-root"),survivingProof))return false;

        var exact=roots.Where(x=>x.UserId==change.Owner&&x.Kind==change.TargetKind&&x.Realm==realm&&
            x.ProvisioningId==change.TargetGeneration&&x.Fingerprint==change.TargetFingerprint&&x.RevokedUtc==target.RevokedUtc);
        if(replacement is not null)
        {
            var history=db.Set<DarkIdentityRootHistory>();
            if(await history.AnyAsync(x=>x.Fingerprint==replacement||x.ProvisioningId==change.Id,ct)||
               await roots.AnyAsync(x=>x.Fingerprint==replacement||x.ProvisioningId==change.Id,ct)||
               await db.DarkIdentityKeys.AnyAsync(x=>x.Fingerprint==replacement,ct))return false;
            if(guard is not null&&!await guard.BeginAsync(change.Id,ct))
                throw new InvalidOperationException("Recovery mutation admission denied.");
            history.Add(new DarkIdentityRootHistory{Fingerprint=replacement,UserId=change.Owner,Kind=change.TargetKind,
                ProvisioningId=change.Id,CreatedUtc=now.UtcDateTime});
            try{await db.SaveChangesAsync(ct);}
            catch(DbUpdateException){db.ChangeTracker.Clear();if(guard is not null)throw;return false;}
            if(await exact.ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Fingerprint,replacement)
                .SetProperty(x=>x.PublicKey,change.ReplacementPublicKey!).SetProperty(x=>x.ProvisioningId,change.Id)
                .SetProperty(x=>x.CreatedUtc,now.UtcDateTime).SetProperty(x=>x.RevokedUtc,(DateTime?)null),ct)!=1)return false;
        }
        else
        {
            if(guard is not null&&!await guard.BeginAsync(change.Id,ct))
                throw new InvalidOperationException("Recovery mutation admission denied.");
            if(await exact.ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,(DateTime?)now.UtcDateTime),ct)!=1)return false;
        }

        // Preserve the account and MFA factor. Invalidate previous recovery proofs and all refresh sessions.
        await db.Set<DarkIdentityMfaRecovery>().Where(x=>x.UserId==change.Owner).ExecuteDeleteAsync(ct);
        await db.Set<DarkIdentityRootChallenge>().Where(x=>x.UserId==change.Owner&&!x.Consumed)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true),ct);
        await db.Set<MfaLoginChallenge>().Where(x=>x.UserId==change.Owner&&!x.Consumed)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true),ct);
        await db.Set<TotpEnrollment>().Where(x=>x.UserId==change.Owner&&!x.Consumed)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.ProtectedSeed,""),ct);
        await db.Set<PasskeyCeremony>().Where(x=>x.UserId==change.Owner&&!x.Consumed)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
        var removed=await db.RefreshTokens.Where(x=>x.UserId==change.Owner).ExecuteDeleteAsync(ct);
        if(guard is not null)
        {
            guard.RecordCommittedMutation(db,change.Id,replacement is not null?AuthRecoveryMutationGuard.RootReplacement:AuthRecoveryMutationGuard.RootRevocation,removed);
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        if(guard is not null&&!await guard.CompleteAsync(change.Id,ct))
            throw new InvalidOperationException("Root lifecycle committed; recovery confirmation unresolved.");
        return true;
    }
}
