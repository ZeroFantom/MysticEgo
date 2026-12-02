namespace Models.Autorization.Services;

// Source version must be monotonic within issuer/person/threshold/policy, including renewals.
// Only a server-configured adapter may implement this contract. No client claims or raw identity data.
public sealed record AgeSourceObservation(AgeAttestation Attestation,long Version,bool Revoked);
public interface IAgeEvidenceSource
{
    string IssuerId { get; }
    Task<AgeSourceObservation?> ReadAsync(Guid personId,int threshold,int policyRevision,CancellationToken ct);
}
