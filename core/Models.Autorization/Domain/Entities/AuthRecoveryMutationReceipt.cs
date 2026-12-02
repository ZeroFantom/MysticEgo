namespace Models.Autorization.Domain.Entities;

/// <summary>Commit evidence for guarded mutations. Retained independently of account deletion.
/// Never a permission grant; only trusted live-source reconciliation may read it.</summary>
public sealed class AuthRecoveryMutationReceipt
{
    public string Realm {get;set;}="";
    public Guid OperationId {get;set;}
    public string Kind {get;set;}="";
    public int SessionsRemoved {get;set;}
}
