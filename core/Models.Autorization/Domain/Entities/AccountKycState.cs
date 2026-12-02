namespace Models.Autorization.Domain.Entities;

/// <summary>Auth-only verification lifecycle; not a credential, age proof or entitlement.</summary>
public sealed class AccountKycState
{
    public Guid UserId { get; set; }
    public Guid AttemptId { get; set; }
    public string State { get; set; } = "";
    public long Revision { get; set; }
    public DateTime UpdatedUtc { get; set; }
    public DateTime? VerifiedUntilUtc { get; set; }
}
