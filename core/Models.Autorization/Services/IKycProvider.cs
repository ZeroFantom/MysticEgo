namespace Models.Autorization.Services;

// A provider outcome is evidence only: never a canonical person, verified account, age proof or entitlement.
public enum KycProviderOutcome
{
    Pending=0, NeedsReview=1, Approved=2, Declined=3, Expired=4, Revoked=5
}

public sealed record KycProviderSession(Guid AttemptId,string ProviderReference,
    Uri? HostedVerificationUri,DateTimeOffset ExpiresAt);

public sealed record KycProviderObservation(Guid AttemptId,string ProviderReference,
    long Version,KycProviderOutcome Outcome,DateTimeOffset ObservedAt);

/// <summary>
/// Auth-side provider boundary; no document, selfie, legal name or biometric payload.
/// Start must be idempotent for the server-generated attempt ID. Read must independently
/// retrieve authoritative provider state for the matching attempt and opaque reference.
/// Errors and unrecognized results must never be treated as approval.
/// A provider approval alone cannot resolve identity uniqueness or authorize an account.
/// </summary>
public interface IKycProvider
{
    string ProviderId { get; }
    Task<KycProviderSession> StartAsync(Guid attemptId,CancellationToken ct);
    Task<KycProviderObservation?> ReadAsync(Guid attemptId,string providerReference,CancellationToken ct);
}
