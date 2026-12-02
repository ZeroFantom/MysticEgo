namespace Models.Autorization.Domain.Entities;

/// <summary>Protected pending replacement bound to one root challenge; never an active factor.</summary>
public sealed class DarkIdentityMfaRecovery
{
    public Guid UserId {get;set;}
    public Guid ChallengeId {get;set;}
    public Guid OldFactorId {get;set;}
    public Guid NewFactorId {get;set;}
    public string ProtectedSeed {get;set;}="";
    public string CredentialFingerprint {get;set;}="";
    public DateTime ExpiresUtc {get;set;}
}
