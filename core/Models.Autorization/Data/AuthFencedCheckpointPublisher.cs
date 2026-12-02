using System.Security.Cryptography;

namespace Models.Autorization.Data;

/// <summary>Trusted offline publisher for a stopped, original SQLite Auth installation.
/// Caller must stop all Auth processes and key-ring writers and provision a private
/// directory outside the backup. SQLite lock protects database writers only.
/// Does not authorize restore, production cutover or reconciliation of pending mutations.</summary>
public static class AuthFencedCheckpointPublisher
{
    public sealed record Published(string EnvelopePath,long Generation,string Sha256);

    public static async Task<Published> PublishAsync(string originalSourcePath,string ringPath,
        string privateParent,string realm,byte[] key,long expectedGeneration,
        AuthRecoveryAuthority publisher,CancellationToken ct=default)
    {
        await using var fence=await AuthSqliteWriterFence.AcquireAsync(originalSourcePath,ct);
        var snapshot=await AuthPrivateSnapshot.CreateAsync(originalSourcePath,privateParent,ct);
        try
        {
            var envelope=await AuthBackupEnvelope.SealAsync(snapshot,ringPath,privateParent,realm,key,ct);
            await using var stream=new FileStream(envelope,FileMode.Open,FileAccess.Read,FileShare.Read);
            var digest=Convert.ToHexString(await SHA256.HashDataAsync(stream,ct));
            // Keep the fence through independent CAS. Unknown CAS outcome leaves
            // the encrypted artifact intact for trusted investigation, never retry blindly.
            if(!await publisher.AdvanceAsync(realm,expectedGeneration,digest,ct))
                throw new InvalidOperationException("Checkpoint publication denied by current authority.");
            return new(envelope,checked(expectedGeneration+1),digest);
        }
        finally
        {
            // The snapshot is a temporary plaintext copy, never the source.
            Directory.Delete(Path.GetDirectoryName(snapshot.SnapshotPath)!,true);
        }
    }
}
