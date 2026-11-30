using Models.Data;
using System.Security.Cryptography;

namespace MysticEgo.Api.Orchestra.Funding;

public sealed record VaultEntry(PaymentSecretScope Scope,long Revision,EncryptedPaymentSecret? Envelope);
[Entity("mysticego.funding.secret.vault",1)]
public sealed class PaymentVaultRecord
{
    [EntityKey] public Guid Id {get;set;}
    public VaultEntry[] Entries {get;set;}=[];
}
public sealed record PaymentVaultStatus(long Revision,bool Stored,string? KeyId);

// Single writer. Internal server use only. Authorization, master-key provisioning,
// backup rollback detection and merchant verification are separate boundaries.
public sealed class PaymentVaultStorage(DynamicEntityStore store)
{
    private static readonly Guid Key=new("17c987d7-0463-49a5-b9f4-dcc27ba47f35");
    private readonly SemaphoreSlim gate=new(1,1);
    private static bool Valid(PaymentSecretScope s)=>s is not null&&s.Owner!=Guid.Empty&&s.ShopId is {Length:>0 and <=32}&&s.ShopId.All(c=>c is >= '0' and <= '9');
    private async Task<VaultEntry[]> Load(CancellationToken ct)
    {
        var row=await store.GetAsync<PaymentVaultRecord>(Key,ct);
        if(row is null)return [];
        if(row.Id!=Key||row.Entries is null||row.Entries.Length>2000||
           row.Entries.Any(x=>x is null||!Valid(x.Scope)||x.Revision<=0)||
           row.Entries.Select(x=>x.Scope).Distinct().Count()!=row.Entries.Length)
            throw new InvalidOperationException("Invalid vault record");
        return row.Entries;
    }
    public async Task<PaymentVaultStatus> Status(PaymentSecretScope scope,CancellationToken ct=default)
    {
        if(!Valid(scope))throw new ArgumentException("Invalid scope");
        await gate.WaitAsync(ct);
        try{
            var row=(await Load(ct)).FirstOrDefault(x=>x.Scope==scope);
            return new(row?.Revision??0,row?.Envelope is not null,row?.Envelope?.KeyId);
        }finally{gate.Release();}
    }
    public async Task<ImportResult> Put(PaymentSecretScope scope,long expectedRevision,ReadOnlyMemory<byte> secret,PaymentSecretCipher cipher,CancellationToken ct=default)
    {
        if(!Valid(scope)||expectedRevision<0||secret.Length is <1 or >512)return ImportResult.Invalid;
        await gate.WaitAsync(ct);
        try{
            var entries=await Load(ct);var row=entries.FirstOrDefault(x=>x.Scope==scope);
            if((row?.Revision??0)!=expectedRevision||expectedRevision==long.MaxValue)return ImportResult.Conflict;
            if(row is null&&entries.Length>=2000)return ImportResult.Invalid;
            var next=new VaultEntry(scope,expectedRevision+1,cipher.Encrypt(scope,secret.Span));
            await store.PutAsync(new PaymentVaultRecord{Id=Key,Entries=[..entries.Where(x=>x.Scope!=scope),next]},ct);
            return ImportResult.Added;
        }finally{gate.Release();}
    }
    public async Task<ImportResult> Revoke(PaymentSecretScope scope,long expectedRevision,CancellationToken ct=default)
    {
        if(!Valid(scope)||expectedRevision<=0)return ImportResult.Invalid;
        await gate.WaitAsync(ct);
        try{
            var entries=await Load(ct);var row=entries.FirstOrDefault(x=>x.Scope==scope);
            if(row is null)return ImportResult.Invalid;
            if(row.Revision!=expectedRevision||expectedRevision==long.MaxValue)return ImportResult.Conflict;
            if(row.Envelope is null)return ImportResult.Duplicate;
            await store.PutAsync(new PaymentVaultRecord{Id=Key,Entries=[..entries.Where(x=>x.Scope!=scope),row with{Revision=expectedRevision+1,Envelope=null}]},ct);
            return ImportResult.Added;
        }finally{gate.Release();}
    }
    // The trusted caller must zero the returned buffer and check merchant authorization.
    // Revocation cannot cancel a request that already obtained plaintext.
    internal async Task<byte[]?> Read(PaymentSecretScope scope,PaymentSecretCipher cipher,CancellationToken ct=default)
    {
        if(!Valid(scope))return null;
        await gate.WaitAsync(ct);
        try{
            var row=(await Load(ct)).FirstOrDefault(x=>x.Scope==scope);
            return row?.Envelope is null?null:cipher.Decrypt(scope,row.Envelope);
        }finally{gate.Release();}
    }
}
