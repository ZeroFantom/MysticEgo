namespace Models.Autorization.Services;

// Internal age-evidence contract, separate from KYC and legal consent/capacity.
// No issuer, persistence, trusted adapter or public admission is implemented here.
public enum AgePredicate { Unknown=0, AtLeast=1, Below=2 }

public sealed record AgeAttestation(Guid PersonId,Guid EvidenceId,int Threshold,AgePredicate Predicate,
    int PolicyRevision,DateTimeOffset IssuedAt,DateTimeOffset ExpiresAt);

public static class AgeAssurancePolicy
{
    // Only evaluate an exact requested threshold and policy. A future trusted evidence reader must
    // authenticate the attestation, check revocation and resolve current identity before calling.
    // Do not infer a birth date or legal capacity and do not treat Unknown as an adult.
    public static AgePredicate Evaluate(AgeAttestation? evidence,Guid person,int threshold,int policyRevision,DateTimeOffset now)
    {
        if(evidence is null||person==Guid.Empty||evidence.PersonId!=person||evidence.EvidenceId==Guid.Empty||
            threshold is <1 or >120||policyRevision<=0||evidence.Threshold!=threshold||
            evidence.PolicyRevision!=policyRevision||evidence.IssuedAt>now||evidence.ExpiresAt<=now||
            evidence.ExpiresAt<=evidence.IssuedAt||evidence.Predicate is not (AgePredicate.AtLeast or AgePredicate.Below))
            return AgePredicate.Unknown;
        return evidence.Predicate;
    }
}
