using Npgsql;

namespace Models.Autorization.Data;

/// <summary>Trusted offline review receipt adapter. Uses an independently provisioned
/// database with a restricted owner or coordinator LOGIN and mandatory VerifyFull TLS.
/// The candidate digest must be computed and independently checked by the trusted caller.
/// A claim is not a startup lease, filesystem attestation or authorization to activate Auth.</summary>
public sealed class AuthActivationReviewAuthority : IAsyncDisposable
{
    private readonly NpgsqlDataSource store;
    public sealed record Review(string Realm,long Generation,string EnvelopeSha256,string RestoreChallenge,
        string CandidateSha256,Guid TargetId,Guid ReviewId);

    public AuthActivationReviewAuthority(string connectionFile)
    {
        if(!Path.IsPathFullyQualified(connectionFile))
            throw new InvalidOperationException("Absolute activation review connection file required.");
        var cs=new NpgsqlConnectionStringBuilder(File.ReadAllText(connectionFile).Trim());
        if(cs.SslMode!=SslMode.VerifyFull)
            throw new InvalidOperationException("Independent activation review requires VerifyFull TLS.");
        store=NpgsqlDataSource.Create(cs.ConnectionString);
    }
    public Task<bool> ApproveAsync(Review review,CancellationToken ct=default)
        =>CallAsync(review,true,ct);
    public Task<bool> ClaimAsync(Review review,CancellationToken ct=default)
        =>CallAsync(review,false,ct);
    /// <summary>Re-measure the actual successful single-use restore before owner review.
    /// Trusted caller must still inspect account state, key custody and writer isolation.</summary>
    public async Task<bool> ApproveCandidateAsync(Review review,AuthBackupEnvelope.Restored candidate,CancellationToken ct=default)
        =>await MatchesCandidateAsync(review,candidate,ct)&&await ApproveAsync(review,ct);

    /// <summary>Re-measure immediately before the independent one-use claim.
    /// This is not a runtime activation lease; the caller must keep the candidate offline.</summary>
    public async Task<bool> ClaimCandidateAsync(Review review,AuthBackupEnvelope.Restored candidate,CancellationToken ct=default)
        =>await MatchesCandidateAsync(review,candidate,ct)&&await ClaimAsync(review,ct);

    private static async Task<bool> MatchesCandidateAsync(Review r,AuthBackupEnvelope.Restored candidate,CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(r);
        ArgumentNullException.ThrowIfNull(candidate);
        if(candidate.SingleUseEvidence is not {} proof||candidate.ActivationAllowed||
            proof.Realm!=r.Realm||proof.Generation!=r.Generation||proof.EnvelopeSha256!=r.EnvelopeSha256||
            proof.Challenge!=r.RestoreChallenge||candidate.CandidateSha256!=r.CandidateSha256)return false;
        return string.Equals(await AuthBackupEnvelope.MeasureQuarantineAsync(candidate,ct),r.CandidateSha256,StringComparison.Ordinal);
    }

    private async Task<bool> CallAsync(Review r,bool approve,CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(r);
        await using var cmd=store.CreateCommand(approve?
            "SELECT recovery_authority.approve_activation_review(@realm,@gen,@envelope,@challenge,@candidate,@target,@review)":
            "SELECT recovery_authority.claim_activation_review(@realm,@gen,@envelope,@challenge,@candidate,@target,@review)");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",r.Realm);
        cmd.Parameters.AddWithValue("gen",r.Generation);
        cmd.Parameters.AddWithValue("envelope",r.EnvelopeSha256);
        cmd.Parameters.AddWithValue("challenge",r.RestoreChallenge);
        cmd.Parameters.AddWithValue("candidate",r.CandidateSha256);
        cmd.Parameters.AddWithValue("target",r.TargetId);
        cmd.Parameters.AddWithValue("review",r.ReviewId);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Unconfirmed activation review result.")};
    }
    public ValueTask DisposeAsync()=>store.DisposeAsync();
}
