namespace Models.Autorization.Services;

// No default thresholds or production activation. Policies must be server-configured and reviewed.
public sealed record EligibilityPolicy(string Capability,int Revision,string Region,int MinimumAge,
    int AgePolicyRevision,bool RequiresConsent,bool RequiresFinancialCapacity);

public sealed record EligibilityPolicyEvidence(Guid UserId,Guid PersonId,string Capability,int Revision,
    string Region,bool RegionAllowed,bool ConsentSatisfied,bool FinancialCapacitySatisfied,
    DateTimeOffset IssuedAt,DateTimeOffset ExpiresAt);

// Trusted adapter must independently authenticate the legal/policy evidence and its revocation.
// This is not a user-provided boolean, and KYC cannot satisfy this interface by itself.
public interface IEligibilityPolicySource
{
    Task<EligibilityPolicyEvidence?> ReadAsync(Guid user,Guid person,EligibilityPolicy policy,CancellationToken ct);
}
