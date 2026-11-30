namespace Models.Autorization.Domain.Entities;

// Ephemeral process identifier, never exposed in diagnostic responses.
public sealed class IdentityWorkerHeartbeat
{
    public Guid InstanceId { get; set; }
    public DateTime SeenUtc { get; set; }
    public bool IterationFailed { get; set; }
}
