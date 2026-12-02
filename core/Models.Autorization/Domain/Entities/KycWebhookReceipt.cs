namespace Models.Autorization.Domain.Entities;

// Durable receipt of a notification, never a verification decision.
public sealed class KycWebhookReceipt
{
    public string ProviderId { get; set; } = "";
    public string EventId { get; set; } = "";
    public Guid AttemptId { get; set; }
    public string BodyDigest { get; set; } = "";
    public DateTime ReceivedUtc { get; set; }
    public DateTime? ProcessedUtc { get; set; }
}
