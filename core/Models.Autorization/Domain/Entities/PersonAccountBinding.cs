namespace Models.Autorization.Domain.Entities;

/// <summary>Auth-only canonical person/account binding. Not a verification result or entitlement.</summary>
public sealed class PersonAccountBinding
{
    public Guid PersonId { get; set; }
    public Guid UserId { get; set; }
    public DateTime CreatedUtc { get; set; }
}
