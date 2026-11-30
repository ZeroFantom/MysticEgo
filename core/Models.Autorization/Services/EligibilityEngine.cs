using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

namespace Models.Autorization.Services;

// Internal unwired prototype. All adapters/policies come from trusted server configuration.
// No tokens, claims, persistent grant, public endpoint or cross-service database access.
public sealed class EligibilityEngine(AuthDbContext db,IKycProvider kyc,IAgeEvidenceSource age,
    IEligibilityPolicySource legal,IReadOnlyDictionary<string,EligibilityPolicy> policies,TimeProvider clock)
{
    public const string GameEnter="game.enter",FinanceInitiate="finance.initiate";
    public enum Result { Denied, Allowed }
    private static DateTime Normalize(DateTime utc)=>new(utc.Ticks-utc.Ticks%10,DateTimeKind.Utc);
    // Member-init projection permits EF to compose the final SQL predicate; a positional
    // record constructor is not a translatable member projection on both providers.
    private sealed class Identity
    {
        public Guid PersonId { get; init; }
        public Guid AttemptId { get; init; }
        public long Revision { get; init; }
        public long EvidenceVersion { get; init; }
        public string Reference { get; init; } = "";
        public DateTime ObservedUtc { get; init; }
        public DateTime StateUntil { get; init; }
        public DateTime DecisionUntil { get; init; }
    }
    private static bool ValidPolicy(string capability,EligibilityPolicy p)=>
        p.Capability==capability&&p.Revision>0&&p.AgePolicyRevision>0&&p.MinimumAge is >=1 and <=120&&
        !string.IsNullOrWhiteSpace(p.Region)&&p.Region.Length<=32&&
        (capability!=FinanceInitiate||p.RequiresFinancialCapacity);

    private IQueryable<Identity> Identities(Guid user,DateTime now)=>
        from b in db.Set<PersonAccountBinding>().AsNoTracking()
        join s in db.Set<AccountKycState>().AsNoTracking() on b.UserId equals s.UserId
        join d in db.Set<KycIdentityDecision>().AsNoTracking() on s.AttemptId equals d.AttemptId
        join e in db.Set<KycProviderEvidence>().AsNoTracking() on s.AttemptId equals e.AttemptId
        where b.UserId==user&&db.Users.Any(u=>u.Id==user&&u.IsActive)&&
            s.State==KycLifecycleLedger.Verified&&s.UpdatedUtc<=now&&s.VerifiedUntilUtc>now&&
            d.UserId==user&&d.PersonId==b.PersonId&&d.DecidedUtc<=now&&d.ValidUntilUtc>now&&
            e.UserId==user&&e.ProviderId==kyc.ProviderId&&e.Version==d.EvidenceVersion&&e.Version>0&&
            e.Outcome==(int)KycProviderOutcome.Approved&&e.ObservedUtc!=null&&e.ObservedUtc<=now&&
            e.ObservedUtc<e.SessionExpiresUtc&&e.ReconciledUtc<=now
        select new Identity{PersonId=b.PersonId,AttemptId=s.AttemptId,Revision=s.Revision,EvidenceVersion=e.Version,
            Reference=e.ProviderReference,ObservedUtc=e.ObservedUtc!.Value,StateUntil=s.VerifiedUntilUtc!.Value,
            DecisionUntil=d.ValidUntilUtc};

    private IQueryable<PersonAgeEvidence> Ages(Guid person,EligibilityPolicy p,DateTime now)=>
        db.Set<PersonAgeEvidence>().AsNoTracking().Where(a=>a.PersonId==person&&a.Threshold==p.MinimumAge&&
            a.PolicyRevision==p.AgePolicyRevision&&a.IssuerId==age.IssuerId&&a.Version>0&&!a.Revoked&&
            a.Predicate==(int)AgePredicate.AtLeast&&a.IssuedUtc<=now&&a.ExpiresUtc>now&&a.ReconciledUtc<=now);

    private static bool LegalMatches(EligibilityPolicyEvidence? e,Guid user,Guid person,EligibilityPolicy p,DateTimeOffset now)
        =>e is not null&&e.UserId==user&&e.PersonId==person&&e.Capability==p.Capability&&e.Revision==p.Revision&&
            e.Region==p.Region&&e.RegionAllowed&&(!p.RequiresConsent||e.ConsentSatisfied)&&
            (!p.RequiresFinancialCapacity||e.FinancialCapacitySatisfied)&&e.IssuedAt<=now&&e.ExpiresAt>now&&e.ExpiresAt>e.IssuedAt;

    public async Task<Result> CheckAsync(Guid user,string capability,CancellationToken ct)
    {
        if(user==Guid.Empty||capability is not (GameEnter or FinanceInitiate)||
            !policies.TryGetValue(capability,out var p)||!ValidPolicy(capability,p))return Result.Denied;
        try
        {
            var start=clock.GetUtcNow();
            var now=Normalize(start.UtcDateTime);
            var identity=await Identities(user,now).SingleOrDefaultAsync(ct);
            if(identity is null)return Result.Denied;
            var storedAge=await Ages(identity.PersonId,p,now).SingleOrDefaultAsync(ct);
            if(storedAge is null)return Result.Denied;

            // Re-read authoritative sources; stale cached approval is insufficient, including on outage.
            var live=await kyc.ReadAsync(identity.AttemptId,identity.Reference,ct);
            if(live is null||live.AttemptId!=identity.AttemptId||live.ProviderReference!=identity.Reference||
                live.Version!=identity.EvidenceVersion||live.Outcome!=KycProviderOutcome.Approved||
                Normalize(live.ObservedAt.UtcDateTime)!=identity.ObservedUtc)return Result.Denied;
            var currentAge=await age.ReadAsync(identity.PersonId,p.MinimumAge,p.AgePolicyRevision,ct);
            if(currentAge is null||currentAge.Revoked||currentAge.Version!=storedAge.Version)return Result.Denied;
            var attestation=currentAge.Attestation;
            if(attestation.EvidenceId!=storedAge.EvidenceId||Normalize(attestation.IssuedAt.UtcDateTime)!=storedAge.IssuedUtc||
                Normalize(attestation.ExpiresAt.UtcDateTime)!=storedAge.ExpiresUtc)return Result.Denied;
            var proof=await legal.ReadAsync(user,identity.PersonId,p,ct);
            var end=clock.GetUtcNow();
            // Prototype maximum read duration, not a production policy or a transferable authorization TTL.
            if(end<start||end-start>TimeSpan.FromSeconds(15)||
                AgeAssurancePolicy.Evaluate(attestation,identity.PersonId,p.MinimumAge,p.AgePolicyRevision,end)!=AgePredicate.AtLeast||
                !LegalMatches(proof,user,identity.PersonId,p,end))return Result.Denied;

            // Single final database query checks the same identity and age versions after external reads.
            now=Normalize(end.UtcDateTime);
            var matchingAges=Ages(identity.PersonId,p,now).Where(a=>a.Version==storedAge.Version&&
                a.EvidenceId==storedAge.EvidenceId&&a.IssuedUtc==storedAge.IssuedUtc&&a.ExpiresUtc==storedAge.ExpiresUtc);
            var valid=await Identities(user,now).Where(i=>i.PersonId==identity.PersonId&&i.AttemptId==identity.AttemptId&&
                i.Revision==identity.Revision&&i.EvidenceVersion==identity.EvidenceVersion&&i.Reference==identity.Reference&&
                i.ObservedUtc==identity.ObservedUtc&&i.StateUntil==identity.StateUntil&&i.DecisionUntil==identity.DecisionUntil&&
                matchingAges.Any()).AnyAsync(ct);
            return valid?Result.Allowed:Result.Denied;
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
        catch(Exception){return Result.Denied;} // no cached fallback, raw exception or PII in response
    }
}
