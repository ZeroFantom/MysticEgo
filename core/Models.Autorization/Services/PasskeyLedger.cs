using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Fido2NetLib;
using Fido2NetLib.Objects;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.DataProtection;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

namespace Models.Autorization.Services;

/// <summary>Internal passkey pilot. Never issues tokens, replaces TOTP or grants root authority.
/// Caller supplies an explicitly approved realm and exact HTTPS origin, not request headers.</summary>
public sealed class PasskeyLedger(AuthDbContext db,IPasswordHasher passwords,string realm,string origin)
{
    public sealed record Ticket(Guid Id,string OptionsJson,DateTime ExpiresUtc);
    public static bool ValidOrigin(string? value)=>Uri.TryCreate(value,UriKind.Absolute,out var u)&&
        u.Scheme=="https"&&u.HostNameType==UriHostNameType.Dns&&u.UserInfo.Length==0&&
        value==u.GetLeftPart(UriPartial.Authority)&&u.Host.Length<=253&&value.Length<=512;
    private string RpId=>new Uri(origin).Host;
    private Fido2 Verifier()=>new(new Fido2Configuration{RPID=RpId,RPName="MysticEgo",
        Origins=new HashSet<string>{origin},ChallengeSize=32,Timeout=120000,AllowCrossOriginRequests=false});
    private static string Hash(byte[] value)=>Convert.ToHexString(SHA256.HashData(value)).ToLowerInvariant();
    private static string Fingerprint(string value)=>Hash(Encoding.UTF8.GetBytes(value));
    private bool Valid(Guid owner,Guid session,string password)=>owner!=Guid.Empty&&session!=Guid.Empty&&
        DarkIdentityProof.ValidRealm(realm)&&ValidOrigin(origin)&&password is {Length:>0 and <=1024};
    private async Task<User?> Account(Guid owner,Guid session,string password,DateTimeOffset now,CancellationToken ct)
    {
        if(!await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking())
            .AnyAsync(x=>x.UserId==owner&&x.SessionId==session&&x.ExpiresAt>now.UtcDateTime&&x.User!.IsActive,ct))return null;
        var user=await db.Users.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==owner&&x.IsActive,ct);
        return user is not null&&passwords.Verify(password,user.PasswordHash)?user:null;
    }
    private IQueryable<AccountPasskey> Keys(Guid owner)=>db.Set<AccountPasskey>().Where(x=>x.UserId==owner&&x.Realm==realm&&x.RpId==RpId);
    private static byte[] Handle(Guid owner)=>owner.ToByteArray();
    public async Task<Ticket?> BeginAsync(Guid owner,Guid session,string password,bool register,DateTimeOffset now,CancellationToken ct,
        IDataProtectionProvider? protection=null,string? code=null)
    {
        if(!Valid(owner,session,password))return null;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return null;
        var utc=now.UtcDateTime;
        if(register&&!await ReserveManagementAttempt(owner,session,utc,ct))return null;
        var user=await Account(owner,session,password,now,ct);
        if(user is null){await tx.CommitAsync(ct);return null;}
        if(await db.Set<PasskeyCeremony>().AnyAsync(x=>x.UserId==owner&&x.WindowEndsUtc>utc,ct))
        {await tx.CommitAsync(ct);return null;}
        if(register&&await db.Set<AccountPasskey>().CountAsync(x=>x.UserId==owner,ct)>=20)
        {await tx.CommitAsync(ct);return null;}
        var factor=await db.Set<AccountTotpFactor>().AsNoTracking().SingleOrDefaultAsync(x=>x.UserId==owner,ct);
        if(register&&factor is not null&&(protection is null||
            !await new TotpFactorLedger(db,protection,realm).VerifyAndConsumeAsync(owner,code,now,ct,factor.FactorId)))
        {await tx.CommitAsync(ct);return null;}
        var keys=await Keys(owner).Where(x=>register||x.RevokedUtc==null).AsNoTracking().ToListAsync(ct);
        var descriptors=keys.Select(x=>new PublicKeyCredentialDescriptor(Convert.FromBase64String(x.CredentialId))).ToArray();
        if(!register&&descriptors.Length==0)return null;
        var fido=Verifier();
        var options=register?fido.RequestNewCredential(new RequestNewCredentialParams{
            User=new Fido2User{Id=Handle(owner),Name=owner.ToString("D"),DisplayName="MysticEgo"},
            ExcludeCredentials=descriptors,AuthenticatorSelection=new AuthenticatorSelection{
                ResidentKey=ResidentKeyRequirement.Required,UserVerification=UserVerificationRequirement.Required},
            AttestationPreference=AttestationConveyancePreference.None}).ToJson():
            fido.GetAssertionOptions(new GetAssertionOptionsParams{AllowedCredentials=descriptors,
                UserVerification=UserVerificationRequirement.Required}).ToJson();
        if(options.Length>65536)return null;
        var id=Guid.NewGuid();var expires=utc.AddMinutes(2);
        await db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
        db.Set<PasskeyCeremony>().Add(new PasskeyCeremony{UserId=owner,Id=id,SessionId=session,Realm=realm,
            Origin=origin,Purpose=register?"register":"assert",OptionsJson=options,CredentialFingerprint=LoginFingerprint(user,factor),
            ExpiresUtc=expires,WindowEndsUtc=utc.AddMinutes(5)});
        await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
        return new(id,options,expires);
    }

    // Shared durable attempt budget with TOTP retirement. Requires account lock.
    private async Task<bool> ReserveManagementAttempt(Guid owner,Guid session,DateTime utc,CancellationToken ct)
    {
        if(!await MfaSessionPolicy.Assured(db,db.RefreshTokens.AsNoTracking())
            .AnyAsync(t=>t.UserId==owner&&t.SessionId==session&&t.ExpiresAt>utc&&t.User!.IsActive,ct))return false;
        return await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO mfa_lifecycle_windows ("UserId","ExpiresUtc","Attempts")
            VALUES ({owner},{utc.AddMinutes(5)},{1})
            ON CONFLICT ("UserId") DO UPDATE SET
                "ExpiresUtc"=CASE WHEN mfa_lifecycle_windows."ExpiresUtc"<={utc} THEN excluded."ExpiresUtc" ELSE mfa_lifecycle_windows."ExpiresUtc" END,
                "Attempts"=CASE WHEN mfa_lifecycle_windows."ExpiresUtc"<={utc} THEN 1 ELSE mfa_lifecycle_windows."Attempts"+1 END
            WHERE mfa_lifecycle_windows."ExpiresUtc"<={utc} OR mfa_lifecycle_windows."Attempts"<5
            """,ct)==1;
    }

    public sealed record KeySummary(string CredentialHash,DateTime CreatedUtc,DateTime? RevokedUtc);
    public async Task<KeySummary[]> ListAsync(Guid owner,CancellationToken ct)
        =>await Keys(owner).AsNoTracking().OrderByDescending(x=>x.CreatedUtc)
            .Select(x=>new KeySummary(x.CredentialHash,x.CreatedUtc,x.RevokedUtc)).Take(20).ToArrayAsync(ct);

    // Internal lifecycle only. Lost-key retirement is not account recovery. A protected
    // account must prove its current TOTP again, not just present an older assured session.
    public async Task<bool> RevokeAsync(Guid owner,Guid session,string password,string credentialHash,
        IDataProtectionProvider protection,string? code,DateTimeOffset now,CancellationToken ct)
        =>await RevokeCoreAsync(owner,session,password,credentialHash,protection,code,now,null,Guid.Empty,ct);

    public Task<bool> RevokeGuardedAsync(Guid owner,Guid session,string password,string credentialHash,
        IDataProtectionProvider protection,string? code,DateTimeOffset now,AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
    {
        RequireGuard(guard,operation);
        return RevokeCoreAsync(owner,session,password,credentialHash,protection,code,now,guard,operation,ct);
    }

    private void RequireGuard(AuthRecoveryMutationGuard guard,Guid operation)
    {
        ArgumentNullException.ThrowIfNull(guard);
        guard.RequireRealm(realm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(operation==Guid.Empty||db.ChangeTracker.Entries().Any())
            throw new InvalidOperationException("Fresh guarded passkey context and operation required.");
    }

    private async Task<bool> RevokeCoreAsync(Guid owner,Guid session,string password,string credentialHash,
        IDataProtectionProvider protection,string? code,DateTimeOffset now,AuthRecoveryMutationGuard? guard,Guid operation,CancellationToken ct)
    {
        if(!Valid(owner,session,password)||credentialHash is not {Length:64}||
            credentialHash.Any(c=>c is not (>= '0' and <= '9' or >= 'a' and <= 'f')))return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct)||
            !await ReserveManagementAttempt(owner,session,now.UtcDateTime,ct))return false;
        if(await Account(owner,session,password,now,ct) is null){await tx.CommitAsync(ct);return false;}
        var key=Keys(owner).Where(x=>x.CredentialHash==credentialHash&&x.RevokedUtc==null);
        if(!await key.AnyAsync(ct)){await tx.CommitAsync(ct);return false;}
        if(await MfaSessionPolicy.HasFactorHistoryAsync(db,owner,ct)&&
            !await new TotpFactorLedger(db,protection,realm).VerifyAndConsumeAsync(owner,code,now,ct)){await tx.CommitAsync(ct);return false;}
        if(guard is not null&&!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        if(await key.ExecuteUpdateAsync(s=>s.SetProperty(x=>x.RevokedUtc,(DateTime?)now.UtcDateTime),ct)!=1)return false;
        await db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner&&!x.Consumed)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
        var removed=await db.RefreshTokens.Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
        if(guard is not null)
        {
            guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.PasskeyRetirement,removed);
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        if(guard is not null&&!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Passkey retirement committed; recovery confirmation unresolved.");
        return true;
    }

    public async Task<bool> CompleteAsync(Guid owner,Guid session,Guid id,string password,bool register,string responseJson,
        DateTimeOffset now,CancellationToken ct)
        =>await CompleteCoreAsync(owner,session,id,password,register,responseJson,now,null,ct);

    public Task<bool> CompleteRegistrationGuardedAsync(Guid owner,Guid session,Guid id,string password,string responseJson,
        DateTimeOffset now,AuthRecoveryMutationGuard guard,CancellationToken ct=default)
    {
        RequireGuard(guard,id);
        return CompleteCoreAsync(owner,session,id,password,true,responseJson,now,guard,ct);
    }

    private async Task<bool> CompleteCoreAsync(Guid owner,Guid session,Guid id,string password,bool register,string responseJson,
        DateTimeOffset now,AuthRecoveryMutationGuard? guard,CancellationToken ct)
    {
        if(!Valid(owner,session,password)||id==Guid.Empty||responseJson is not {Length:>0 and <=65536})return false;
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        if(!await AccountLifecycleLock.AcquireAsync(db,owner,ct))return false;
        var pending=db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner&&x.Id==id&&x.SessionId==session&&
            x.Realm==realm&&x.Origin==origin&&x.Purpose==(register?"register":"assert")&&!x.Consumed&&x.ExpiresUtc>now.UtcDateTime);
        var row=await pending.AsNoTracking().SingleOrDefaultAsync(ct);
        if(row is null)return false;
        if(register&&!await ReserveManagementAttempt(owner,session,now.UtcDateTime,ct))return false;
        var user=await Account(owner,session,password,now,ct);
        if(user is null){await tx.CommitAsync(ct);return false;}
        var factor=await db.Set<AccountTotpFactor>().AsNoTracking().SingleOrDefaultAsync(x=>x.UserId==owner,ct);
        if(row.CredentialFingerprint!=LoginFingerprint(user,factor)){await tx.CommitAsync(ct);return false;}
        // A matched response uses up the ceremony even on verification failure.
        if(await pending.ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct)!=1)return false;
        bool ok=false;
        try
        {
            var fido=Verifier();
            if(register)
            {
                var response=JsonSerializer.Deserialize<AuthenticatorAttestationRawResponse>(responseJson);
                if(response?.RawId is {Length:>0 and <=1024})
                {
                    var options=CredentialCreateOptions.FromJson(row.OptionsJson);
                    if(options.User.Id.SequenceEqual(Handle(owner)))
                    {
                        var result=await fido.MakeNewCredentialAsync(new MakeNewCredentialParams{
                            AttestationResponse=response,OriginalOptions=options,
                            IsCredentialIdUniqueToUserCallback=async (args,token)=>
                                !await db.Set<AccountPasskey>().AnyAsync(x=>x.CredentialHash==Hash(args.CredentialId),token)},ct);
                        if(result.Id is {Length:>0 and <=1024}&&result.PublicKey is {Length:>0 and <=3072}&&
                            result.User.Id.SequenceEqual(Handle(owner))&&result.Id.SequenceEqual(response.RawId))
                        {
                            if(guard is not null&&!await guard.BeginAsync(id,ct))
                                throw new InvalidOperationException("Recovery mutation admission denied.");
                            db.Set<AccountPasskey>().Add(new AccountPasskey{CredentialHash=Hash(result.Id),UserId=owner,
                                Realm=realm,RpId=RpId,CredentialId=Convert.ToBase64String(result.Id),
                                PublicKey=Convert.ToBase64String(result.PublicKey),SignCount=result.SignCount,CreatedUtc=now.UtcDateTime});
                            await db.SaveChangesAsync(ct);ok=true;
                        }
                    }
                }
            }
            else
            {
                ok=await VerifyAssertionLockedAsync(owner,row.OptionsJson,responseJson,ct) is not null;
            }
        }
        catch(Exception ex) when(ex is Fido2VerificationException or JsonException or FormatException or ArgumentException or CryptographicException)
        {ok=false;}
        catch(DbUpdateException){db.ChangeTracker.Clear();return false;}
        if(ok&&guard is not null)
        {
            await db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner&&!x.Consumed)
                .ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct);
            var removed=await db.RefreshTokens.Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
            guard.RecordCommittedMutation(db,id,AuthRecoveryMutationGuard.PasskeyRegistration,removed);
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        if(ok&&guard is not null&&!await guard.CompleteAsync(id,ct))
            throw new InvalidOperationException("Passkey registration committed; recovery confirmation unresolved.");
        return ok;
    }

    // Both authenticated proof tests and the internal login ceremony call this exact
    // verifier while holding the same account lock. Never expose a detached login grant.
    internal async Task<string?> VerifyAssertionLockedAsync(Guid owner,string optionsJson,string responseJson,CancellationToken ct)
    {
        if(db.Database.CurrentTransaction is null)throw new InvalidOperationException("Passkey proof requires transaction");
        var response=JsonSerializer.Deserialize<AuthenticatorAssertionRawResponse>(responseJson);
        if(response?.RawId is not {Length:>0 and <=1024})return null;
        var hash=Hash(response.RawId);
        var key=await Keys(owner).AsNoTracking().SingleOrDefaultAsync(x=>x.CredentialHash==hash&&x.RevokedUtc==null,ct);
        if(key is null||key.SignCount<0||key.SignCount>uint.MaxValue||
            !Convert.FromBase64String(key.CredentialId).SequenceEqual(response.RawId))return null;
        var result=await Verifier().MakeAssertionAsync(new MakeAssertionParams{
            AssertionResponse=response,OriginalOptions=AssertionOptions.FromJson(optionsJson),
            StoredPublicKey=Convert.FromBase64String(key.PublicKey),StoredSignatureCounter=(uint)key.SignCount,
            IsUserHandleOwnerOfCredentialIdCallback=(args,token)=>Task.FromResult(
                args.UserHandle.SequenceEqual(Handle(owner))&&args.CredentialId.SequenceEqual(response.RawId))},ct);
        if(!result.CredentialId.SequenceEqual(response.RawId))return null;
        return await Keys(owner).Where(x=>x.CredentialHash==hash&&x.RevokedUtc==null&&x.SignCount==key.SignCount)
            .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.SignCount,(long)result.SignCount),ct)==1?hash:null;
    }

    private static string LoginFingerprint(User user,AccountTotpFactor? factor)
        =>Fingerprint("mysticego.passkey.login.v1\\n"+user.PasswordHash+"\\n"+
            (factor is null?"none":factor.FactorId.ToString("D")+":"+(factor.Enabled?"active":"retired")));

    // Named-account pilot only. No public account discovery; allowlist is mandatory at Auth boundary.
    internal async Task<Ticket?> BeginLoginLockedAsync(User user,DateTimeOffset now,CancellationToken ct)
    {
        if(db.Database.CurrentTransaction is null)throw new InvalidOperationException("Passkey login requires transaction");
        if(!user.IsActive||!DarkIdentityProof.ValidRealm(realm)||!ValidOrigin(origin))return null;
        var utc=now.UtcDateTime;
        var owner=user.Id;
        var factor=await db.Set<AccountTotpFactor>().AsNoTracking().SingleOrDefaultAsync(x=>x.UserId==owner,ct);
        if(factor is {Enabled:false})return null;
        if(await db.Set<PasskeyCeremony>().AnyAsync(x=>x.UserId==owner&&x.WindowEndsUtc>utc,ct))return null;
        var keys=await Keys(owner).Where(x=>x.RevokedUtc==null).AsNoTracking().ToListAsync(ct);
        if(keys.Count is <1 or >20)return null;
        var descriptors=keys.Select(x=>new PublicKeyCredentialDescriptor(Convert.FromBase64String(x.CredentialId))).ToArray();
        var options=Verifier().GetAssertionOptions(new GetAssertionOptionsParams{AllowedCredentials=descriptors,
            UserVerification=UserVerificationRequirement.Required}).ToJson();
        if(options.Length>65536)return null;
        var id=Guid.NewGuid();var expires=utc.AddMinutes(2);
        await db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner).ExecuteDeleteAsync(ct);
        db.Set<PasskeyCeremony>().Add(new PasskeyCeremony{UserId=owner,Id=id,SessionId=Guid.Empty,Realm=realm,
            Origin=origin,Purpose="login",OptionsJson=options,CredentialFingerprint=LoginFingerprint(user,factor),
            ExpiresUtc=expires,WindowEndsUtc=utc.AddMinutes(5)});
        await db.SaveChangesAsync(ct);
        return new(id,options,expires);
    }

    // Consume on a matched request, even on an invalid signature or TOTP.
    // Caller must commit failure attempts, and commit success only with the new session.
    internal async Task<(string Hash,Guid? Factor)?> CompleteLoginLockedAsync(User user,Guid id,string responseJson,
        string? code,IDataProtectionProvider protection,DateTimeOffset now,CancellationToken ct)
    {
        if(db.Database.CurrentTransaction is null)throw new InvalidOperationException("Passkey login requires transaction");
        if(!user.IsActive||!DarkIdentityProof.ValidRealm(realm)||!ValidOrigin(origin)||id==Guid.Empty||
            responseJson is not {Length:>0 and <=65536})return null;
        var owner=user.Id;
        var pending=db.Set<PasskeyCeremony>().Where(x=>x.UserId==owner&&x.Id==id&&x.SessionId==Guid.Empty&&
            x.Realm==realm&&x.Origin==origin&&x.Purpose=="login"&&!x.Consumed&&x.ExpiresUtc>now.UtcDateTime);
        var row=await pending.AsNoTracking().SingleOrDefaultAsync(ct);
        if(row is null)return null;
        if(await pending.ExecuteUpdateAsync(s=>s.SetProperty(x=>x.Consumed,true).SetProperty(x=>x.OptionsJson,""),ct)!=1)return null;
        var factor=await db.Set<AccountTotpFactor>().AsNoTracking().SingleOrDefaultAsync(x=>x.UserId==owner,ct);
        if(factor is {Enabled:false}||row.CredentialFingerprint!=LoginFingerprint(user,factor))return null;
        string? hash;
        try{hash=await VerifyAssertionLockedAsync(owner,row.OptionsJson,responseJson,ct);}
        catch(Exception ex) when(ex is Fido2VerificationException or JsonException or FormatException or ArgumentException or CryptographicException)
        {return null;}
        if(hash is null)return null;
        if(factor is not null&&!await new TotpFactorLedger(db,protection,realm).VerifyAndConsumeAsync(owner,code,now,ct,factor.FactorId))
            return null;
        return (hash,factor?.FactorId);
    }

}
