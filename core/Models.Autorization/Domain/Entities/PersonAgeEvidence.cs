namespace Models.Autorization.Domain.Entities;

// Current minimal age evidence per canonical person, exact threshold and policy.
public sealed class PersonAgeEvidence
{
    public Guid PersonId { get; set; }
    public int Threshold { get; set; }
    public int PolicyRevision { get; set; }
    public string IssuerId { get; set; } = "";
    public Guid EvidenceId { get; set; }
    public long Version { get; set; }
    public int Predicate { get; set; }
    public DateTime IssuedUtc { get; set; }
    public DateTime ExpiresUtc { get; set; }
    public DateTime ReconciledUtc { get; set; }
    public bool Revoked { get; set; }
}
