using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Internal initial-root provisioning pilot. No DI, HTTP or authority issuance.
/// A trusted offline operator must independently verify owner and hardware provenance before signing.
/// The pinned provisioning key is server supplied, never derived from a request.
/// Key possession is not hardware attestation. Do not use these records for login/recovery yet.</summary>
public sealed class DarkIdentityRootProvisioning(AuthDbContext db,RSA provisionerPublicKey)
{
    public sealed record Grant(Guid Id,Guid Owner,string Realm,string MobilePublicKey,string CardPublicKey,
        long IssuedUnix,long ExpiresUnix);
    public const string Protocol="mysticego.darkidentity.initial-root.v1";
    public const string PossessionProtocol="mysticego.darkidentity.initial-root-possession.v1";

    public static byte[] Payload(Grant grant)
    {
        if(!DarkIdentityProof.CanonicalKey(grant.MobilePublicKey,out var mobile)||
           !DarkIdentityProof.CanonicalKey(grant.CardPublicKey,out var card))
            throw new ArgumentException("Invalid root key");
        return Encoding.UTF8.GetBytes(string.Join("\n",Protocol,grant.Id.ToString("D"),
            grant.Owner.ToString("D"),grant.Realm,mobile,card,
            grant.IssuedUnix.ToString(CultureInfo.InvariantCulture),grant.ExpiresUnix.ToString(CultureInfo.InvariantCulture)));
    }

    public static byte[] Possession(Grant grant,string kind)
    {
        if(kind is not ("mobile" or "darkcard"))throw new ArgumentException("Invalid root kind");
        return Encoding.UTF8.GetBytes(string.Join("\n",PossessionProtocol,kind,
            Convert.ToHexString(SHA256.HashData(Payload(grant))).ToLowerInvariant()));
    }

    public async Task<bool> ProvisionAsync(Grant grant,string? approval,string? mobileProof,string? cardProof,
        string expectedRealm,DateTimeOffset now,CancellationToken ct)
        =>await ProvisionCoreAsync(grant,approval,mobileProof,cardProof,expectedRealm,now,null,ct);

    public Task<bool> ProvisionGuardedAsync(Grant grant,string? approval,string? mobileProof,string? cardProof,
        string expectedRealm,DateTimeOffset now,AuthRecoveryMutationGuard guard,CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(guard);
        guard.RequireRealm(expectedRealm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(db.ChangeTracker.Entries().Any())throw new InvalidOperationException("Fresh guarded root context required.");
        return ProvisionCoreAsync(grant,approval,mobileProof,cardProof,expectedRealm,now,guard,ct);
    }

    private async Task<bool> ProvisionCoreAsync(Grant grant,string? approval,string? mobileProof,string? cardProof,
        string expectedRealm,DateTimeOffset now,AuthRecoveryMutationGuard? guard,CancellationToken ct)
    {
        if(grant.Id==Guid.Empty||grant.Owner==Guid.Empty||
           !DarkIdentityProof.ValidRealm(expectedRealm)||grant.Realm!=expectedRealm||
           !DarkIdentityProof.CanonicalKey(grant.MobilePublicKey,out var mobile)||
           !DarkIdentityProof.CanonicalKey(grant.CardPublicKey,out var card)||mobile==card||
           provisionerPublicKey.KeySize<2048||approval is not {Length:>0 and <=2048})return false;
        var unix=now.ToUnixTimeSeconds();
        if(grant.IssuedUnix<unix-600||grant.IssuedUnix>unix||grant.ExpiresUnix<=unix||
           grant.ExpiresUnix>grant.IssuedUnix+600)return false;
        try
        {
            var signature=Convert.FromBase64String(approval);
            if(Convert.ToBase64String(signature)!=approval||
               !provisionerPublicKey.VerifyData(Payload(grant),signature,HashAlgorithmName.SHA256,RSASignaturePadding.Pss))
                return false;
        }
        catch(Exception ex) when(ex is CryptographicException or FormatException or ArgumentException)
        {return false;}
        if(!DarkIdentityProof.Verify(grant.MobilePublicKey,Possession(grant,"mobile"),mobileProof)||
           !DarkIdentityProof.Verify(grant.CardPublicKey,Possession(grant,"darkcard"),cardProof))return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,grant.Owner,ct)||
           !await db.Users.AnyAsync(x=>x.Id==grant.Owner&&x.IsActive,ct))return false;
        var roots=db.Set<DarkIdentityRootKey>();
        if(await roots.AnyAsync(x=>x.UserId==grant.Owner||x.ProvisioningId==grant.Id||
            x.Fingerprint==mobile||x.Fingerprint==card,ct)||
           await db.Set<DarkIdentityRootHistory>().AnyAsync(x=>x.ProvisioningId==grant.Id||x.Fingerprint==mobile||x.Fingerprint==card,ct)||
           await db.DarkIdentityKeys.AnyAsync(x=>x.Fingerprint==mobile||x.Fingerprint==card,ct))
            return false;
        if(guard is not null&&!await guard.BeginAsync(grant.Id,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        // Never promote a candidate, even one belonging to the same owner.
        // Unique indexes arbitrate concurrent root enrollment across different accounts.
        roots.AddRange(new DarkIdentityRootKey{UserId=grant.Owner,Kind="mobile",Realm=grant.Realm,
                Fingerprint=mobile,PublicKey=grant.MobilePublicKey,ProvisioningId=grant.Id,CreatedUtc=now.UtcDateTime},
            new DarkIdentityRootKey{UserId=grant.Owner,Kind="darkcard",Realm=grant.Realm,
                Fingerprint=card,PublicKey=grant.CardPublicKey,ProvisioningId=grant.Id,CreatedUtc=now.UtcDateTime});
        db.Set<DarkIdentityRootHistory>().AddRange(
            new DarkIdentityRootHistory{Fingerprint=mobile,UserId=grant.Owner,Kind="mobile",ProvisioningId=grant.Id,CreatedUtc=now.UtcDateTime},
            new DarkIdentityRootHistory{Fingerprint=card,UserId=grant.Owner,Kind="darkcard",ProvisioningId=grant.Id,CreatedUtc=now.UtcDateTime});
        try
        {
            if(guard is not null)
            {
                await db.Set<DarkIdentityMfaRecovery>().Where(x=>x.UserId==grant.Owner).ExecuteDeleteAsync(ct);
                await db.Set<DarkIdentityRootChallenge>().Where(x=>x.UserId==grant.Owner&&!x.Consumed)
                    .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true),ct);
                await db.Set<MfaLoginChallenge>().Where(x=>x.UserId==grant.Owner&&!x.Consumed)
                    .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true),ct);
                await db.Set<TotpEnrollment>().Where(x=>x.UserId==grant.Owner&&!x.Consumed)
                    .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.ProtectedSeed,""),ct);
                await db.Set<PasskeyCeremony>().Where(x=>x.UserId==grant.Owner&&!x.Consumed)
                    .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
                var removed=await db.RefreshTokens.Where(x=>x.UserId==grant.Owner).ExecuteDeleteAsync(ct);
                guard.RecordCommittedMutation(db,grant.Id,AuthRecoveryMutationGuard.RootProvisioning,removed);
            }
            await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        }
        catch(DbUpdateException){db.ChangeTracker.Clear();if(guard is not null)throw;return false;}
        if(guard is not null&&!await guard.CompleteAsync(grant.Id,ct))
            throw new InvalidOperationException("Root provisioning committed; recovery confirmation unresolved.");
        return true;
    }
}
