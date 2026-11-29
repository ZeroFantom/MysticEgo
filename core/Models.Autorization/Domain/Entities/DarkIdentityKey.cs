namespace Models.Autorization.Domain.Entities;

// Candidate only: proof of possession is not hardware attestation or recovery authority.
public sealed class DarkIdentityKey
{
    public Guid Id {get;set;}
    public Guid UserId {get;set;}
    public string Kind {get;set;}="";
    public string? Realm {get;set;}
    public string Fingerprint {get;set;}="";
    public string PublicKey {get;set;}="";
    public DateTime CreatedUtc {get;set;}
    public DateTime? RevokedUtc {get;set;}
}
public sealed class DarkIdentityChallenge
{
    public Guid Id {get;set;}
    public Guid UserId {get;set;}
    public Guid SessionId {get;set;}
    public Guid? TargetMobileAgentId {get;set;}
    public string Kind {get;set;}="";
    public string Fingerprint {get;set;}="";
    public string PublicKey {get;set;}="";
    public string Realm {get;set;}="";
    public string Nonce {get;set;}="";
    public DateTime ExpiresUtc {get;set;}
    public DateTime? ConsumedUtc {get;set;}
}
