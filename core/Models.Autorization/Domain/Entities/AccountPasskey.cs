namespace Models.Autorization.Domain.Entities;

/// <summary>Ordinary WebAuthn credential, never a DarkIdentity root.</summary>
public sealed class AccountPasskey
{
    public string CredentialHash {get;set;}="";
    public Guid UserId {get;set;}
    public string Realm {get;set;}="";
    public string RpId {get;set;}="";
    public string CredentialId {get;set;}="";
    public string PublicKey {get;set;}="";
    public long SignCount {get;set;}
    public DateTime CreatedUtc {get;set;}
    public DateTime? RevokedUtc {get;set;}
}

public sealed class PasskeyCeremony
{
    public Guid UserId {get;set;}
    public Guid Id {get;set;}
    public Guid SessionId {get;set;}
    public string Realm {get;set;}="";
    public string Origin {get;set;}="";
    public string Purpose {get;set;}="";
    public string OptionsJson {get;set;}="";
    public string CredentialFingerprint {get;set;}="";
    public DateTime ExpiresUtc {get;set;}
    public DateTime WindowEndsUtc {get;set;}
    public bool Consumed {get;set;}
}
