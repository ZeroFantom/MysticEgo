namespace Models.Autorization.Domain.Entities;

/// <summary>Auth-owned monotonic key revision, shared by every Auth replica. No private material.</summary>
public sealed class WorkloadKeyState
{
    public Guid IdentityId {get;set;}
    public long Revision {get;set;}
    public string KeyId {get;set;}="";
    public bool Revoked {get;set;}
    // Empty means an unbound legacy revision. A bound revision cannot downgrade.
    public string ClientCertificateSha256 {get;set;}="";
}
