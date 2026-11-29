namespace Models.Autorization.Domain.Entities;

// Review metadata only. This row is never an authorization grant, session or credential.
public sealed class DarkIdentityRecoveryReview
{
    public Guid Id {get;set;}
    public Guid UserId {get;set;}
    public Guid ExternalCaseId {get;set;}
    public Guid OpenedBy {get;set;}
    public Guid? ReviewedBy {get;set;}
    public string Realm {get;set;}="";
    public string ReplacementFingerprint {get;set;}="";
    public string State {get;set;}="pending";
    public DateTime CreatedUtc {get;set;}
    public DateTime ExpiresUtc {get;set;}
    public DateTime? ReviewedUtc {get;set;}
}
