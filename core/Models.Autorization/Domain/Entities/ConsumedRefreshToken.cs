namespace Models.Autorization.Domain.Entities;

/// <summary>Hash-only receipt for a consumed refresh token, retained until its original expiry.</summary>
public sealed class ConsumedRefreshToken
{
    public string TokenHash { get; set; } = "";
    public Guid UserId { get; set; }
    public Guid SessionId { get; set; }
    public DateTime ExpiresUtc { get; set; }
}
