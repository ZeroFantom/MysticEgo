namespace Models.Autorization.Domain.Entities;

// Minimal record of an independently reviewed identity decision. Not a credential or age proof.
public sealed class KycIdentityDecision
{
    public Guid AttemptId { get; set; }
    public Guid UserId { get; set; }
    public Guid PersonId { get; set; }
    public Guid ReviewCaseId { get; set; }
    public Guid ReviewerId { get; set; }
    public long EvidenceVersion { get; set; }
    public DateTime DecidedUtc { get; set; }
    public DateTime ValidUntilUtc { get; set; }
}
