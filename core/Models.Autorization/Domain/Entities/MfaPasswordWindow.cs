namespace Models.Autorization.Domain.Entities;

/// <summary>Account-wide password-first MFA attempt window, shared by Auth replicas.</summary>
public sealed class MfaPasswordWindow
{
    public Guid UserId {get;set;}
    public DateTime ExpiresUtc {get;set;}
    public int Attempts {get;set;}
}
