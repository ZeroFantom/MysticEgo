using System.Globalization;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Configuration;
using Models.Autorization.Data;

namespace Models.Autorization.Security;

/// <summary>Explicit, locally provisioned grant. One public key and target audience per pilot identity.</summary>
public sealed class WorkloadGrant
{
    public Guid IdentityId {get;set;}
    public string PublicKeyPath {get;set;}="";
    public string Audience {get;set;}="";
    public string[] Scopes {get;set;}=[];
    public long KeyRevision {get;set;}
    public bool KeyRevoked {get;set;}
    public string? ClientCertificateSha256 {get;set;}
}

public sealed record WorkloadProof(Guid IdentityId,Guid Nonce,long IssuedUnix,string Audience,string Scope,string Signature);
public sealed record WorkloadAccess(string AccessToken,DateTime ExpiresAt);

/// <summary>Separate proof-of-key workload issuance; never creates account roles, refresh tokens or sessions.
/// Configured certificate-bound grants issue short-lived certificate-bound access tokens;
/// unconfigured legacy grants remain bearer-only.</summary>
public sealed class WorkloadTrust
{
    public const string CertificatePilotAudience="mysticego.service.orchestra";
    public const string CertificatePilotScope="managed.peers.verify";
    private sealed record Grant(RSAParameters Key,string KeyId,string Audience,HashSet<string> Scopes,long Revision,bool Revoked,string? CertificateSha256);
    private readonly Dictionary<Guid,Grant> grants=new();
    private readonly JwtOptions jwt;

    public WorkloadTrust(JwtOptions jwt,IEnumerable<WorkloadGrant> configured)
    {
        if(!jwt.EnableKeyRing||string.IsNullOrWhiteSpace(jwt.PrivateKeyPath)||!Label(jwt.Issuer,256)||
            string.IsNullOrWhiteSpace(jwt.Audience)||jwt.Audience.StartsWith("mysticego.service.",StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Workload proof requires RSA ring signing and an explicit issuer");
        _=JwtSigningKeys.SigningKey(jwt);
        this.jwt=jwt;
        var fingerprints=new HashSet<string>(StringComparer.Ordinal);
        var signingKeys=new[]{jwt.PublicKeyPath!}.Concat(jwt.AdditionalPublicKeyPaths)
            .Select(path=>JwtSigningKeys.ParsePublic(File.ReadAllText(path)).KeyId).ToHashSet(StringComparer.Ordinal);
        foreach(var item in configured)
        {
            if(grants.Count>=256||item.IdentityId==Guid.Empty||!AudienceValid(item.Audience)||
                string.Equals(item.Audience,jwt.Audience,StringComparison.Ordinal)||
                !Path.IsPathFullyQualified(item.PublicKeyPath)||item.Scopes is null||
                item.Scopes.Length is <1 or >16||item.Scopes.Any(x=>!Label(x,80))||
                item.KeyRevision<0||item.KeyRevoked&&item.KeyRevision==0||
                item.ClientCertificateSha256 is not null&&(item.KeyRevision<=0||!WorkloadCertificateBinding.IsCanonical(item.ClientCertificateSha256)||
                    item.Audience!=CertificatePilotAudience||item.Scopes.Length!=1||item.Scopes[0]!=CertificatePilotScope))
                throw new InvalidOperationException("Invalid workload grant");
            var key=JwtSigningKeys.ParsePublic(File.ReadAllText(item.PublicKeyPath));
            if(!fingerprints.Add(key.KeyId)||!grants.TryAdd(item.IdentityId,new(key.Parameters,key.KeyId,item.Audience,
                new HashSet<string>(item.Scopes,StringComparer.Ordinal),item.KeyRevision,item.KeyRevoked,item.ClientCertificateSha256)))
                throw new InvalidOperationException("Duplicate workload identity or public key");
            if(signingKeys.Contains(key.KeyId))
                throw new InvalidOperationException("Workload and Auth signing keys must differ");
        }
        if(grants.Count==0)throw new InvalidOperationException("Workload grants are empty");
    }

    // Only an explicitly authorized local provisioning run calls this method.
    // Normal replicas read persisted state and cannot silently re-register a retired key.
    public async Task ApplyKeyRevisionsAsync(AuthDbContext db,CancellationToken ct)
    {
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        foreach(var (id,grant) in grants.Where(x=>x.Value.Revision>0).OrderBy(x=>x.Key))
            await ApplyRevisionLockedAsync(db,id,grant,ct);
        await tx.CommitAsync(ct);
    }

    /// <summary>Internal explicit local provisioning pilot. Trusted caller authorizes the
    /// configured identity and realm. No network endpoint or permission grant is provided.</summary>
    public async Task ApplyKeyRevisionGuardedAsync(AuthDbContext db,Guid identity,string expectedRealm,
        AuthRecoveryMutationGuard guard,Guid operation,CancellationToken ct=default)
    {
        ArgumentNullException.ThrowIfNull(guard);
        guard.RequireRealm(expectedRealm);
        AuthRecoveryMutationGuard.RequireClean(db);
        if(!DarkIdentityProof.ValidRealm(expectedRealm)||operation==Guid.Empty||db.ChangeTracker.Entries().Any()||
            !grants.TryGetValue(identity,out var grant)||grant.Revision<=0)
            throw new InvalidOperationException("Explicit guarded workload revision required.");
        await using var tx=await db.Database.BeginTransactionAsync(ct);
        // Serialize guarded changes on the identity row before inspecting its revision.
        if(await db.ManagedIdentities.Where(x=>x.Id==identity&&x.Enabled)
            .ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,true),ct)!=1)
            throw new InvalidOperationException("Active workload identity required.");
        var state=await db.Set<Models.Autorization.Domain.Entities.WorkloadKeyState>().AsNoTracking()
            .SingleOrDefaultAsync(x=>x.IdentityId==identity,ct);
        if(state is not null&&state.Revision==grant.Revision&&state.KeyId==grant.KeyId&&state.Revoked==grant.Revoked&&
            state.ClientCertificateSha256==(grant.CertificateSha256??""))
            throw new InvalidOperationException("Revision already applied; reconcile the original operation if needed.");
        if(state is null?(grant.Revision!=1||grant.Revoked):
            (grant.Revision<=1||state.Revision!=grant.Revision-1||
             !(state.KeyId==grant.KeyId&&!state.Revoked&&grant.Revoked&&
                 state.ClientCertificateSha256==(grant.CertificateSha256??"")||
               state.KeyId!=grant.KeyId&&!grant.Revoked&&
                 (state.ClientCertificateSha256==""||grant.CertificateSha256 is not null))))
            throw new InvalidOperationException("Workload key revision conflict");
        if(!await guard.BeginAsync(operation,ct))
            throw new InvalidOperationException("Recovery mutation admission denied.");
        await ApplyRevisionLockedAsync(db,identity,grant,ct);
        guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.WorkloadRevision,0);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if(!await guard.CompleteAsync(operation,ct))
            throw new InvalidOperationException("Workload revision committed; recovery confirmation unresolved.");
    }

    private static async Task ApplyRevisionLockedAsync(AuthDbContext db,Guid id,Grant grant,CancellationToken ct)
    {
            if(grant.Revision==1&&!grant.Revoked)
            {
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT INTO workload_key_states ("IdentityId","Revision","KeyId","Revoked","ClientCertificateSha256")
                    SELECT {id},{grant.Revision},{grant.KeyId},{false},{grant.CertificateSha256??""}
                    WHERE EXISTS (SELECT 1 FROM managed_identities WHERE "Id"={id} AND "Enabled"={true})
                    ON CONFLICT ("IdentityId") DO NOTHING
                    """,ct);
            }
            else if(grant.Revision>1)
            {
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE workload_key_states
                    SET "Revision"={grant.Revision},"KeyId"={grant.KeyId},"Revoked"={grant.Revoked},
                        "ClientCertificateSha256"={grant.CertificateSha256??""}
                    WHERE "IdentityId"={id} AND "Revision"={grant.Revision-1}
                      AND (("KeyId"={grant.KeyId} AND "Revoked"={false} AND {grant.Revoked}={true}
                            AND "ClientCertificateSha256"={grant.CertificateSha256??""})
                        OR ("KeyId"<>{grant.KeyId} AND {grant.Revoked}={false}
                            AND ("ClientCertificateSha256"='' OR {grant.CertificateSha256??""}<>'')))
                      AND EXISTS (SELECT 1 FROM managed_identities WHERE "Id"={id} AND "Enabled"={true})
                    """,ct);
            }
            var state=await db.Set<Models.Autorization.Domain.Entities.WorkloadKeyState>().AsNoTracking()
                .SingleOrDefaultAsync(x=>x.IdentityId==id,ct);
            if(state is null||state.Revision!=grant.Revision||state.KeyId!=grant.KeyId||state.Revoked!=grant.Revoked||
                state.ClientCertificateSha256!=(grant.CertificateSha256??""))
                throw new InvalidOperationException("Workload key revision conflict");
    }

    private static bool Label(string? s,int max)=>s is {Length:>0}&&s.Length<=max&&
        s.All(c=>char.IsAsciiLetterOrDigit(c)||c is '.' or '_' or '-' or ':');
    private static bool AudienceValid(string? s)=>Label(s,128)&&s!.StartsWith("mysticego.service.",StringComparison.Ordinal)
        &&s.Length>"mysticego.service.".Length;

    /// <summary>ASCII, newline-separated signed fields; all labels are restricted, UUIDs use lowercase D format.</summary>
    public static byte[] SigningInput(string issuer,WorkloadProof proof)
        =>Encoding.ASCII.GetBytes(string.Join("\n","mysticego.workload-proof.v1",issuer,
            proof.IdentityId.ToString("D"),proof.Nonce.ToString("D"),proof.IssuedUnix.ToString(CultureInfo.InvariantCulture),
            proof.Audience,proof.Scope));

    public async Task<WorkloadAccess?> ExchangeAsync(AuthDbContext db,WorkloadProof proof,DateTimeOffset now,CancellationToken ct,X509Certificate2? clientCertificate=null,AuthRecoveryMutationGuard? guard=null)
    {
        if(proof.IdentityId==Guid.Empty||proof.Nonce==Guid.Empty||!grants.TryGetValue(proof.IdentityId,out var grant)||
            grant.Revoked||proof.Audience!=grant.Audience||proof.Scope is null||!grant.Scopes.Contains(proof.Scope)||
            proof.IssuedUnix<now.ToUnixTimeSeconds()-30||proof.IssuedUnix>now.ToUnixTimeSeconds()+30||
            proof.Signature is not {Length:>0 and <=4096}||
            grant.CertificateSha256 is not null&&(clientCertificate is null||
                WorkloadCertificateBinding.Thumbprint(clientCertificate)!=grant.CertificateSha256))return null;
        try
        {
            var signature=Convert.FromBase64String(proof.Signature);
            using var rsa=RSA.Create();rsa.ImportParameters(grant.Key);
            if(signature.Length!=grant.Key.Modulus!.Length||
                !rsa.VerifyData(SigningInput(jwt.Issuer,proof),signature,HashAlgorithmName.SHA256,RSASignaturePadding.Pss))
                return null;
        }
        catch(Exception ex) when(ex is FormatException or CryptographicException or ArgumentException){return null;}

        if(guard is not null)AuthRecoveryMutationGuard.RequireClean(db);
        await using var transaction=guard is null?null:await db.Database.BeginTransactionAsync(ct);
        var operation=Guid.NewGuid();
        if(guard is not null)
        {
            // The same row lock serializes guarded revocation/key revision/exchange.
            // Legacy revision-zero grants are not admitted by the strict path.
            if(grant.Revision<=0||await db.ManagedIdentities.Where(x=>x.Id==proof.IdentityId&&x.Enabled)
                .ExecuteUpdateAsync(q=>q.SetProperty(x=>x.Enabled,true),ct)!=1)return null;
            now=DateTimeOffset.UtcNow;
            if(proof.IssuedUnix<now.ToUnixTimeSeconds()-30||proof.IssuedUnix>now.ToUnixTimeSeconds()+30||
               !await db.Set<Models.Autorization.Domain.Entities.WorkloadKeyState>().AsNoTracking()
                    .AnyAsync(x=>x.IdentityId==proof.IdentityId&&x.Revision==grant.Revision&&x.KeyId==grant.KeyId&&!x.Revoked&&
                        x.ClientCertificateSha256==(grant.CertificateSha256??""),ct)||
               await db.Set<Models.Autorization.Domain.Entities.WorkloadProofReceipt>().AsNoTracking()
                    .AnyAsync(x=>x.IdentityId==proof.IdentityId&&x.Nonce==proof.Nonce,ct))return null;
            if(!await guard.BeginAsync(operation,ct))
                throw new InvalidOperationException("Recovery mutation admission denied.");
        }
        // Shared DB uniqueness consumes one proof across replicas. The enabled identity predicate
        // prevents issuance from a previously revoked registration; in-flight revocation can race.
        var receiptExpiry=now.UtcDateTime.AddMinutes(2);
        var inserted=await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO workload_proof_receipts ("IdentityId","Nonce","ExpiresUtc")
            SELECT {proof.IdentityId},{proof.Nonce},{receiptExpiry}
            WHERE EXISTS (SELECT 1 FROM managed_identities WHERE "Id"={proof.IdentityId} AND "Enabled"={true})
              AND (({grant.Revision}=0 AND NOT EXISTS
                  (SELECT 1 FROM workload_key_states WHERE "IdentityId"={proof.IdentityId}))
                OR EXISTS (SELECT 1 FROM workload_key_states WHERE "IdentityId"={proof.IdentityId}
                    AND "Revision"={grant.Revision} AND "KeyId"={grant.KeyId} AND "Revoked"={false}
                    AND "ClientCertificateSha256"={grant.CertificateSha256??""}))
            ON CONFLICT ("IdentityId","Nonce") DO NOTHING
            """,ct);
        if(inserted!=1)
        {
            if(guard is not null)throw new InvalidOperationException("Workload proof admission changed.");
            return null;
        }
        var expired=await db.Set<Models.Autorization.Domain.Entities.WorkloadProofReceipt>().AsNoTracking()
            .Where(x=>x.ExpiresUtc<=now.UtcDateTime).OrderBy(x=>x.ExpiresUtc).Take(128).ToListAsync(ct);
        foreach(var row in expired)
            await db.Set<Models.Autorization.Domain.Entities.WorkloadProofReceipt>()
                .Where(x=>x.IdentityId==row.IdentityId&&x.Nonce==row.Nonce&&x.ExpiresUtc<=now.UtcDateTime).ExecuteDeleteAsync(ct);
        var expires=now.UtcDateTime.AddMinutes(2);
        var claims=new List<Claim>{new Claim(JwtRegisteredClaimNames.Sub,proof.IdentityId.ToString("D")),
            new Claim(JwtRegisteredClaimNames.Jti,Guid.NewGuid().ToString("D")),
            new Claim("token_use","service"),new Claim("scope",proof.Scope),
            new Claim("identity_id",proof.IdentityId.ToString("D")),
            new Claim("workload_key_id",grant.KeyId),new Claim("workload_key_revision",grant.Revision.ToString(CultureInfo.InvariantCulture),ClaimValueTypes.Integer64)};
        if(grant.CertificateSha256 is { } thumbprint)
            claims.Add(new Claim("cnf",JsonSerializer.Serialize(new Dictionary<string,string>{{"x5t#S256",thumbprint}}),JsonClaimValueTypes.Json));
        var token=new JwtSecurityToken(jwt.Issuer,grant.Audience,claims,now.UtcDateTime,expires,JwtSigningKeys.SigningKey(jwt));
        if(guard is not null)
        {
            guard.RecordCommittedMutation(db,operation,AuthRecoveryMutationGuard.WorkloadExchange,0);
            await db.SaveChangesAsync(ct);
            await transaction!.CommitAsync(ct);
            if(!await guard.CompleteAsync(operation,ct))
                throw new InvalidOperationException("Workload proof exchange unconfirmed.");
        }
        return new(new JwtSecurityTokenHandler().WriteToken(token),expires);
    }

    /// <summary>Authoritative online check for the specific signed service token.
    /// No arbitrary identity lookup. Only registered, active positive revisions are accepted.
    /// Bound tokens are denied by default. Only peer introspection explicitly opts in;
    /// the Orchestra resource must independently check the presented TLS certificate.</summary>
    public async Task<bool> IsActiveAsync(AuthDbContext db,string token,string audience,string scope,CancellationToken ct,
        bool allowCertificateBound=false)
    {
        if(string.IsNullOrEmpty(token)||token.Length>16384)return false;
        var resolver=JwtSigningKeys.ValidationParameters(jwt).IssuerSigningKeyResolver;
        if(allowCertificateBound&&(audience!=CertificatePilotAudience||scope!=CertificatePilotScope))return false;
        if(resolver is null||ValidateWithResolver(token,jwt.Issuer,audience,scope,resolver,allowCertificateBound) is not Guid identity||
           !grants.TryGetValue(identity,out var grant)||grant.Revoked||grant.Revision<=0||
           grant.Audience!=audience||!grant.Scopes.Contains(scope)||
           !WorkloadCertificateBinding.TryRead(token,out var bound)||bound!=grant.CertificateSha256)return false;
        // The exact same immutable token was signature-validated immediately above.
        var payload=new JwtSecurityTokenHandler().ReadJwtToken(token);
        var revisions=payload.Claims.Where(x=>x.Type=="workload_key_revision").ToArray();
        var keys=payload.Claims.Where(x=>x.Type=="workload_key_id").ToArray();
        if(revisions.Length!=1||keys.Length!=1||
           !long.TryParse(revisions[0].Value,NumberStyles.None,CultureInfo.InvariantCulture,out var revision)||
           revision!=grant.Revision||keys[0].Value!=grant.KeyId)return false;
        return await db.Set<Models.Autorization.Domain.Entities.WorkloadKeyState>().AsNoTracking()
            .AnyAsync(x=>x.IdentityId==identity&&x.Revision==revision&&x.KeyId==grant.KeyId&&!x.Revoked&&
                x.ClientCertificateSha256==(grant.CertificateSha256??"")&&db.ManagedIdentities.Any(d=>d.Id==identity&&d.Enabled),ct);
    }

    /// <summary>Dedicated consumer validation. Never use the ordinary account/device scheme for service tokens.</summary>
    public static Guid? Validate(string token,JwtOptions publicTrust,string audience,string scope)
    {
        if(!publicTrust.EnableKeyRing||!AudienceValid(audience)||!Label(scope,80)||
           !string.IsNullOrWhiteSpace(publicTrust.PrivateKeyPath)||string.IsNullOrWhiteSpace(publicTrust.Audience)||
           publicTrust.Audience.StartsWith("mysticego.service.",StringComparison.OrdinalIgnoreCase))return null;
        try
        {
            return ValidateWithResolver(token,publicTrust.Issuer,audience,scope,
                JwtSigningKeys.ValidationParameters(publicTrust).IssuerSigningKeyResolver!);
        }
        catch(Exception ex) when(ex is SecurityTokenException or ArgumentException or InvalidOperationException or IOException or CryptographicException){return null;}
    }

    /// <summary>Reuse the node's active public ring resolver, but never its account authorization policy.</summary>
    public static Guid? ValidateWithResolver(string token,string issuer,string audience,string scope,IssuerSigningKeyResolver resolver,bool allowCertificateBound=false)
    {
        if(!Label(issuer,256)||!AudienceValid(audience)||!Label(scope,80)||
           string.IsNullOrEmpty(token)||token.Length>16384||resolver is null)return null;
        try
        {
            var parameters=new TokenValidationParameters
            {
                ValidateIssuer=true,ValidIssuer=issuer,ValidateAudience=true,ValidAudience=audience,
                ValidateLifetime=true,RequireExpirationTime=true,RequireSignedTokens=true,
                ValidateIssuerSigningKey=true,ValidAlgorithms=[SecurityAlgorithms.RsaSha256],
                TryAllIssuerSigningKeys=false,ClockSkew=TimeSpan.FromSeconds(5),
                IgnoreTrailingSlashWhenValidatingAudience=false,
                IssuerSigningKeyResolver=(raw,securityToken,kid,p)=>string.IsNullOrEmpty(kid)
                    ?Array.Empty<SecurityKey>():resolver(raw,securityToken,kid,p)
            };
            var principal=new JwtSecurityTokenHandler{MapInboundClaims=false}.ValidateToken(token,parameters,out var validated);
            if(validated is not JwtSecurityToken jwtToken||jwtToken.Audiences.Count()!=1||jwtToken.Audiences.Single()!=audience||jwtToken.ValidTo<=DateTime.UtcNow||
                !WorkloadCertificateBinding.TryRead(token,out var bound)||bound is not null&&!allowCertificateBound)return null;
            string? One(string name)
            {
                var values=principal.FindAll(name).ToArray();
                return values.Length==1?values[0].Value:null;
            }
            if(One("token_use")!="service"||One("scope")!=scope||
                principal.HasClaim(x=>x.Type is "role" or "role_code" or "permission" or "mystic_session" or ClaimTypes.Role or ClaimTypes.NameIdentifier)||
                !Guid.TryParse(One("identity_id"),out var id)||id==Guid.Empty||One("sub")!=id.ToString("D"))return null;
            return id;
        }
        catch(Exception ex) when(ex is SecurityTokenException or ArgumentException or InvalidOperationException or IOException or CryptographicException){return null;}
    }
}
