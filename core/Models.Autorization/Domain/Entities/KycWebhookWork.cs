namespace Models.Autorization.Domain.Entities;

// Technical work metadata; receipt remains the authoritative deduplication key.
public sealed class KycWebhookWork
{
    public string ProviderId { get; set; } = "";
    public string EventId { get; set; } = "";
    public string State { get; set; } = "queued";
    public int AttemptCount { get; set; }
    public DateTime NextAttemptUtc { get; set; }
    public Guid? LeaseId { get; set; }
    public DateTime? LeaseUntilUtc { get; set; }
    public string LastErrorCode { get; set; } = "";
    public DateTime UpdatedUtc { get; set; }
}
