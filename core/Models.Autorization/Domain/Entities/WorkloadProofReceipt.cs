namespace Models.Autorization.Domain.Entities;

/// <summary>One-use workload assertion receipt, shared by Auth replicas.</summary>
public sealed class WorkloadProofReceipt
{
    public Guid IdentityId {get;set;}
    public Guid Nonce {get;set;}
    public DateTime ExpiresUtc {get;set;}
}
