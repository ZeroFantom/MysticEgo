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

    /// <summary>Reserve an offline handoff after re-measuring a claimed candidate.
    /// The independent reservation burns the review generation and blocks normal guarded
    /// startup/mutations until explicit owner abandonment. Never removes quarantine.</summary>
    public async Task<bool> ReserveHandoffAsync(Review review,AuthBackupEnvelope.Restored candidate,
        Guid handoffId,CancellationToken ct=default)
    {
        if(handoffId==Guid.Empty||!await MatchesCandidateAsync(review,candidate,ct))return false;
        await using var cmd=store.CreateCommand("SELECT recovery_authority.reserve_activation_handoff(@realm,@gen,@envelope,@challenge,@candidate,@target,@review,@handoff)");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",review.Realm);
        cmd.Parameters.AddWithValue("gen",review.Generation);
        cmd.Parameters.AddWithValue("envelope",review.EnvelopeSha256);
        cmd.Parameters.AddWithValue("challenge",review.RestoreChallenge);
        cmd.Parameters.AddWithValue("candidate",review.CandidateSha256);
        cmd.Parameters.AddWithValue("target",review.TargetId);
        cmd.Parameters.AddWithValue("review",review.ReviewId);
        cmd.Parameters.AddWithValue("handoff",handoffId);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Unconfirmed handoff reservation.")};
    }

    /// <summary>Owner-only abandonment after independent offline verification.
    /// Does not authorize the candidate or recover its burned generation.</summary>
    public async Task<bool> AbandonHandoffAsync(string realm,Guid handoffId,CancellationToken ct=default)
    {
        await using var cmd=store.CreateCommand("SELECT recovery_authority.abandon_activation_handoff(@realm,@handoff)");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",realm);
        cmd.Parameters.AddWithValue("handoff",handoffId);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Unconfirmed handoff abandonment.")};
    }

    /// <summary>Owner-only registration of the separately provisioned target LOGIN.
    /// The caller must independently verify custody of its credentials.</summary>
    public async Task<bool> RegisterTargetAsync(string realm,Guid targetId,string login,CancellationToken ct=default)
    {
        if(targetId==Guid.Empty||string.IsNullOrWhiteSpace(login)||login.Length>63)return false;
        await using var cmd=store.CreateCommand("SELECT recovery_authority.register_activation_target(@realm,@target,CAST(@login AS name))");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",realm);
        cmd.Parameters.AddWithValue("target",targetId);
        cmd.Parameters.AddWithValue("login",login);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Unconfirmed target registration.")};
    }

    /// <summary>Target-only acknowledgement of the exact measured candidate.
    /// Independent authority checks session_user against the role captured at reservation.
    /// This does not start Auth or lift the quarantine.</summary>
    public async Task<bool> AcknowledgeTargetAsync(Review review,AuthBackupEnvelope.Restored candidate,
        Guid handoffId,CancellationToken ct=default)
    {
        if(handoffId==Guid.Empty||!await MatchesCandidateAsync(review,candidate,ct))return false;
        await using var cmd=store.CreateCommand("SELECT recovery_authority.acknowledge_activation_target(@realm,@gen,@target,@review,@handoff,@candidate)");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",review.Realm);
        cmd.Parameters.AddWithValue("gen",review.Generation);
        cmd.Parameters.AddWithValue("target",review.TargetId);
        cmd.Parameters.AddWithValue("review",review.ReviewId);
        cmd.Parameters.AddWithValue("handoff",handoffId);
        cmd.Parameters.AddWithValue("candidate",review.CandidateSha256);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Unconfirmed target acknowledgement.")};
    }

    /// <summary>Owner-only preparation against the actual quarantined candidate.
    /// The evidence digest is a trusted external report reference, not a fencing proof.
    /// The caller must keep all candidate writers excluded throughout the operation.</summary>
    public async Task<bool> PrepareCutoverAsync(Review review,AuthBackupEnvelope.Restored candidate,
        Guid holdId,Guid handoffId,string expectedLogin,string newLogin,string evidenceSha256,CancellationToken ct=default)
    {
        if(holdId==Guid.Empty||handoffId==Guid.Empty||!ValidDigest(evidenceSha256)||
            string.IsNullOrWhiteSpace(expectedLogin)||string.IsNullOrWhiteSpace(newLogin)||expectedLogin==newLogin||
            !await MatchesCandidateAsync(review,candidate,ct))return false;
        await using var cmd=store.CreateCommand("SELECT recovery_authority.prepare_runtime_cutover(@realm,@hold,@handoff,@gen,@review,@target,@candidate,@expected,@next,@evidence)");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",review.Realm);
        cmd.Parameters.AddWithValue("hold",holdId);
        cmd.Parameters.AddWithValue("handoff",handoffId);
        cmd.Parameters.AddWithValue("gen",review.Generation);
        cmd.Parameters.AddWithValue("review",review.ReviewId);
        cmd.Parameters.AddWithValue("target",review.TargetId);
        cmd.Parameters.AddWithValue("candidate",review.CandidateSha256);
        cmd.Parameters.AddWithValue("expected",expectedLogin);
        cmd.Parameters.AddWithValue("next",newLogin);
        cmd.Parameters.AddWithValue("evidence",evidenceSha256);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Unconfirmed cutover preparation.")};
    }

    /// <summary>Owner-only issuance; remeasure the actual candidate, never release quarantine.</summary>
    public Task<bool> IssueStartupIntentAsync(Review review,AuthBackupEnvelope.Restored candidate,
        Guid holdId,Guid handoffId,Guid intentId,string evidenceSha256,CancellationToken ct=default)
        =>StartupIntentAsync(review,candidate,holdId,handoffId,intentId,evidenceSha256,true,ct);

    /// <summary>Successor-only claim; not runtime admission or an activation lease.</summary>
    public Task<bool> ClaimStartupIntentAsync(Review review,AuthBackupEnvelope.Restored candidate,
        Guid holdId,Guid handoffId,Guid intentId,string evidenceSha256,CancellationToken ct=default)
        =>StartupIntentAsync(review,candidate,holdId,handoffId,intentId,evidenceSha256,false,ct);

    private async Task<bool> StartupIntentAsync(Review review,AuthBackupEnvelope.Restored candidate,
        Guid holdId,Guid handoffId,Guid intentId,string evidenceSha256,bool issue,CancellationToken ct)
    {
        if(holdId==Guid.Empty||handoffId==Guid.Empty||intentId==Guid.Empty||!ValidDigest(evidenceSha256)||
            !await MatchesCandidateAsync(review,candidate,ct))return false;
        await using var cmd=store.CreateCommand(issue?
            "SELECT recovery_authority.issue_startup_intent(@realm,@hold,@handoff,@intent,@candidate,@evidence)":
            "SELECT recovery_authority.claim_startup_intent(@realm,@hold,@handoff,@intent,@candidate,@evidence)");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",review.Realm);
        cmd.Parameters.AddWithValue("hold",holdId);
        cmd.Parameters.AddWithValue("handoff",handoffId);
        cmd.Parameters.AddWithValue("intent",intentId);
        cmd.Parameters.AddWithValue("candidate",review.CandidateSha256);
        cmd.Parameters.AddWithValue("evidence",evidenceSha256);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Unconfirmed startup intent.")};
    }

    /// <summary>Acceptance-only atomic transfer into a durable runtime window.
    /// Requires an explicit dedicated EXECUTE grant; no general mutator grant.
    /// The caller must retain the local writer fence and independent custody.
    /// Does not remove the quarantine or start the application.</summary>
    public Task<bool> AdmitMeasuredRuntimeAsync(Review review,AuthBackupEnvelope.Restored candidate,
        Guid holdId,Guid handoffId,Guid intentId,Guid windowId,string evidenceSha256,CancellationToken ct=default)
        =>AdmitMeasuredRuntimeAsync(store,review,candidate,holdId,handoffId,intentId,windowId,evidenceSha256,ct);

    internal static async Task<bool> AdmitMeasuredRuntimeAsync(NpgsqlDataSource store,Review review,AuthBackupEnvelope.Restored candidate,
        Guid holdId,Guid handoffId,Guid intentId,Guid windowId,string evidenceSha256,CancellationToken ct)
    {
        if(holdId==Guid.Empty||handoffId==Guid.Empty||intentId==Guid.Empty||windowId==Guid.Empty||
            windowId==handoffId||!ValidDigest(evidenceSha256)||!await MatchesCandidateAsync(review,candidate,ct))return false;
        await using var cmd=store.CreateCommand("SELECT recovery_authority.admit_restored_runtime(@realm,@hold,@handoff,@intent,@window,@candidate,@evidence)");
        cmd.CommandTimeout=5;
        cmd.Parameters.AddWithValue("realm",review.Realm);
        cmd.Parameters.AddWithValue("hold",holdId);
        cmd.Parameters.AddWithValue("handoff",handoffId);
        cmd.Parameters.AddWithValue("intent",intentId);
        cmd.Parameters.AddWithValue("window",windowId);
        cmd.Parameters.AddWithValue("candidate",review.CandidateSha256);
        cmd.Parameters.AddWithValue("evidence",evidenceSha256);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Unconfirmed restored runtime admission.")};
    }

    private static bool ValidDigest(string? digest)=>digest is {Length:64}&&digest.All(c=>c is >= '0' and <= '9' or >= 'A' and <= 'F');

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
