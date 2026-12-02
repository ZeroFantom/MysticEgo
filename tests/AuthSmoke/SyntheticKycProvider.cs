using Models.Autorization.Services;

// Test assembly only. No HTTP, real credentials, SDK, DI registration or production configuration.
internal sealed class SyntheticKycProvider(Func<DateTimeOffset> clock):IKycProvider
{
    private sealed class Entry(KycProviderSession session,DateTimeOffset now)
    {
        public KycProviderSession Session { get; }=session;
        public KycProviderObservation Observation { get; set; }=
            new(session.AttemptId,session.ProviderReference,1,KycProviderOutcome.Pending,now);
    }
    private readonly object gate=new();
    private readonly Dictionary<Guid,Entry> entries=new();
    private bool available=true;
    public string ProviderId=>"synthetic-fixture";
    public void SetAvailable(bool value){lock(gate)available=value;}
    private void Check(CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        if(!available)throw new InvalidOperationException("Synthetic provider unavailable");
    }

    public Task<KycProviderSession> StartAsync(Guid attemptId,CancellationToken ct)
    {
        lock(gate)
        {
            Check(ct);
            if(attemptId==Guid.Empty)throw new ArgumentException("Invalid attempt",nameof(attemptId));
            if(entries.TryGetValue(attemptId,out var existing))
                return Task.FromResult(existing.Session);
            var now=clock().ToUniversalTime();
            var session=new KycProviderSession(attemptId,Guid.NewGuid().ToString("N"),null,now.AddMinutes(15));
            entries.Add(attemptId,new Entry(session,now));
            return Task.FromResult(session);
        }
    }

    public Task<KycProviderObservation?> ReadAsync(Guid attemptId,string providerReference,CancellationToken ct)
    {
        lock(gate)
        {
            Check(ct);
            if(!entries.TryGetValue(attemptId,out var entry)||
                !string.Equals(entry.Session.ProviderReference,providerReference,StringComparison.Ordinal))
                return Task.FromResult<KycProviderObservation?>(null);
            var now=clock().ToUniversalTime();
            if(now>=entry.Session.ExpiresAt&&entry.Observation.Outcome is KycProviderOutcome.Pending or KycProviderOutcome.NeedsReview)
                entry.Observation=entry.Observation with{Version=entry.Observation.Version+1,Outcome=KycProviderOutcome.Expired,ObservedAt=now};
            return Task.FromResult<KycProviderObservation?>(entry.Observation);
        }
    }

    // Only the fixture operator can simulate an upstream result; not part of IKycProvider.
    public bool Advance(Guid attemptId,KycProviderOutcome outcome)
    {
        lock(gate)
        {
            if(!available||!entries.TryGetValue(attemptId,out var entry))return false;
            var now=clock().ToUniversalTime();
            var old=entry.Observation;
            if(now<old.ObservedAt||now>=entry.Session.ExpiresAt&&outcome!=KycProviderOutcome.Revoked)return false;
            var allowed=old.Outcome switch
            {
                KycProviderOutcome.Pending=>outcome is KycProviderOutcome.NeedsReview or KycProviderOutcome.Approved or KycProviderOutcome.Declined or KycProviderOutcome.Revoked,
                KycProviderOutcome.NeedsReview=>outcome is KycProviderOutcome.Approved or KycProviderOutcome.Declined or KycProviderOutcome.Revoked,
                KycProviderOutcome.Approved=>outcome==KycProviderOutcome.Revoked,
                _=>false
            };
            if(!allowed)return false;
            entry.Observation=old with{Version=old.Version+1,Outcome=outcome,ObservedAt=now};
            return true;
        }
    }
}
