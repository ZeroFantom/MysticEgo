namespace Models.Autorization.Domain.Entities;

/// <summary>One bounded root proof window per account. Not a recovery grant.</summary>
public sealed class DarkIdentityRootChallenge
{
    public Guid UserId {get;set;}
    public Guid Id {get;set;}
    public Guid ProvisioningId {get;set;}
    public Guid FactorId {get;set;}
    public string Realm {get;set;}="";
    public string Kind {get;set;}="";
    public string Fingerprint {get;set;}="";
    public string OperationDigest {get;set;}="";
    public string Nonce {get;set;}="";
    public DateTime ExpiresUtc {get;set;}
    public DateTime WindowEndsUtc {get;set;}
    public int Attempts {get;set;}
    public bool Consumed {get;set;}
}
