namespace Models.Autorization.Domain.Entities;

/// <summary>Separate internal root pilot registry, never populated from candidate/presence receipts.
/// Not a login credential or recovery grant. Initial provisioning only.</summary>
public sealed class DarkIdentityRootKey
{
    public Guid UserId {get;set;}
    public string Kind {get;set;}="";
    public string Realm {get;set;}="";
    public string Fingerprint {get;set;}="";
    public string PublicKey {get;set;}="";
    public Guid ProvisioningId {get;set;}
    public DateTime CreatedUtc {get;set;}
    public DateTime? RevokedUtc {get;set;}
}
