namespace Models.Autorization.Domain.Entities;

/// <summary>Short-lived, session-bound pending TOTP setup. Never an active MFA factor.</summary>
public sealed class TotpEnrollment
{
    public Guid UserId {get;set;}
    public Guid SessionId {get;set;}
    public Guid FactorId {get;set;}
    public string Realm {get;set;}="";
    public string ProtectedSeed {get;set;}="";
    public string CredentialFingerprint {get;set;}="";
    public DateTime ExpiresUtc {get;set;}
    public int Attempts {get;set;}
    public bool Consumed {get;set;}
}
