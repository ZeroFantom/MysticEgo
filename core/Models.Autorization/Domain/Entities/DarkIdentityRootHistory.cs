namespace Models.Autorization.Domain.Entities;

/// <summary>Fingerprint reservations survive root replacement while the account exists.</summary>
public sealed class DarkIdentityRootHistory
{
    public string Fingerprint {get;set;}="";
    public Guid UserId {get;set;}
    public string Kind {get;set;}="";
    public Guid ProvisioningId {get;set;}
    public DateTime CreatedUtc {get;set;}
}
