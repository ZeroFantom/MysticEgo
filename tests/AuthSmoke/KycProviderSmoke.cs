using Models.Autorization.Services;

internal static class KycProviderSmoke
{
    public static async Task Run(Guid attempt)
    {
        var now=DateTimeOffset.UtcNow;
        var fixture=new SyntheticKycProvider(()=>now);
        IKycProvider provider=fixture;
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        var starts=await Task.WhenAll(Enumerable.Range(0,8).Select(_=>Task.Run(()=>provider.StartAsync(attempt,default))));
        var session=starts[0];
        Require(starts.All(x=>x==session)&&session.AttemptId==attempt&&session.HostedVerificationUri is null,
            "Synthetic start must be idempotent and not open a hosted site");
        var other=await provider.StartAsync(Guid.NewGuid(),default);
        Require(other.ProviderReference!=session.ProviderReference&&
            await provider.ReadAsync(other.AttemptId,session.ProviderReference,default)==null&&
            await provider.ReadAsync(attempt,other.ProviderReference,default)==null,
            "Provider reference accepted for another attempt");
        var pending=await provider.ReadAsync(attempt,session.ProviderReference,default);
        Require(pending is {Version:1,Outcome:KycProviderOutcome.Pending},"Unexpected initial provider result");
        now=now.AddSeconds(1);
        Require(fixture.Advance(attempt,KycProviderOutcome.NeedsReview),"Synthetic review failed");
        var review=await provider.ReadAsync(attempt,session.ProviderReference,default);
        Require(review is {Version:2,Outcome:KycProviderOutcome.NeedsReview},"Review result missing");
        now=now.AddSeconds(1);
        Require(fixture.Advance(attempt,KycProviderOutcome.Approved)&&
            !fixture.Advance(attempt,KycProviderOutcome.Pending),"Synthetic outcome regression accepted");
        var approved=await provider.ReadAsync(attempt,session.ProviderReference,default);
        Require(approved is {Version:3,Outcome:KycProviderOutcome.Approved}&&
            await provider.ReadAsync(attempt,session.ProviderReference,default)==approved,
            "Stable provider approval observation missing");
        fixture.SetAvailable(false);
        var outage=false;
        try{await provider.ReadAsync(attempt,session.ProviderReference,default);}
        catch(InvalidOperationException){outage=true;}
        Require(outage,"Provider outage returned a result");
        fixture.SetAvailable(true);
        using var cancelled=new CancellationTokenSource();
        cancelled.Cancel();
        var stopped=false;
        try{await provider.StartAsync(Guid.NewGuid(),cancelled.Token);}
        catch(OperationCanceledException){stopped=true;}
        Require(stopped,"Provider ignored cancellation");
        now=other.ExpiresAt;
        var expired=await provider.ReadAsync(other.AttemptId,other.ProviderReference,default);
        Require(expired is {Version:2,Outcome:KycProviderOutcome.Expired}&&
            !fixture.Advance(other.AttemptId,KycProviderOutcome.Approved),"Expired fixture accepted approval");
        Require(fixture.Advance(attempt,KycProviderOutcome.Revoked),"Provider revocation missing");
        var revoked=await provider.ReadAsync(attempt,session.ProviderReference,default);
        Require(revoked is {Version:4,Outcome:KycProviderOutcome.Revoked}&&
            !fixture.Advance(attempt,KycProviderOutcome.Approved),"Revoked provider result accepted replay");
        var denied=await provider.StartAsync(Guid.NewGuid(),default);
        Require(fixture.Advance(denied.AttemptId,KycProviderOutcome.Declined)&&
            (await provider.ReadAsync(denied.AttemptId,denied.ProviderReference,default))?.Outcome==KycProviderOutcome.Declined,
            "Provider decline not preserved");
        Console.WriteLine("KYC provider fixture smoke passed (idempotence, correlation, stable version, outage, cancellation, expiry, decline and revocation)");
    }
}
