namespace Models.Autorization.Domain.Entities;

/// <summary>One password-first challenge/attempt window per account; only a hash of the bearer secret is stored.</summary>
public sealed class MfaLoginChallenge
{
    public Guid UserId {get;set;}
    public Guid FactorId {get;set;}
    public string ChallengeHash {get;set;}="";
    public string CredentialFingerprint {get;set;}="";
    public DateTime ExpiresUtc {get;set;}
    public int Attempts {get;set;}
    public bool Consumed {get;set;}
}
