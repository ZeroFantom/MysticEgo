namespace Models.Autorization.Domain.Entities;

// A diagnostic proof of possession, never an enrollment or authentication grant.
public sealed class DarkIdentityRecoveryProof
{
    public Guid ReviewId {get;set;}
    public Guid OperatorId {get;set;}
    public Guid SessionId {get;set;}
    public string Nonce {get;set;}="";
    public DateTime CreatedUtc {get;set;}
    public DateTime ExpiresUtc {get;set;}
    public DateTime? ConsumedUtc {get;set;}
}
