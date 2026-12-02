namespace Models.Autorization.Domain.Entities;

/// <summary>Shared attempt budget for sensitive factor lifecycle actions.</summary>
public sealed class MfaLifecycleWindow
{
    public Guid UserId {get;set;}
    public DateTime ExpiresUtc {get;set;}
    public int Attempts {get;set;}
}
