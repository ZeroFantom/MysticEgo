namespace Models.Autorization.Domain.Entities;

/// <summary>Auth-only correlation and last accepted upstream observation; never an entitlement.</summary>
public sealed class KycProviderEvidence
{
    public Guid AttemptId { get; set; }
    public Guid UserId { get; set; }
    public string ProviderId { get; set; } = "";
    public string ProviderReference { get; set; } = "";
    public DateTime CreatedUtc { get; set; }
    public DateTime SessionExpiresUtc { get; set; }
    public long Version { get; set; }
    public int? Outcome { get; set; }
    public DateTime? ObservedUtc { get; set; }
    public DateTime? ReconciledUtc { get; set; }
}
