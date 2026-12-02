namespace Models.Autorization.Domain.Entities;

// Records an authorized reopening of KYC, not account or credential recovery.
public sealed class KycRecoveryDecision
{
    public Guid CaseId { get; set; }
    public Guid UserId { get; set; }
    public Guid PersonId { get; set; }
    public Guid PreviousAttemptId { get; set; }
    public Guid NewAttemptId { get; set; }
    public Guid ReviewerId { get; set; }
    public DateTime DecidedUtc { get; set; }
}
