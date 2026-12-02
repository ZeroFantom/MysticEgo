namespace Models.Autorization.Domain.Entities;

/// <summary>Internal MFA factor; no enrollment or login endpoint in this increment.</summary>
public sealed class AccountTotpFactor
{
    public Guid UserId {get;set;}
    public Guid FactorId {get;set;}
    public string ProtectedSeed {get;set;}="";
    public long LastCounter {get;set;}=-1;
    public bool Enabled {get;set;}
}
