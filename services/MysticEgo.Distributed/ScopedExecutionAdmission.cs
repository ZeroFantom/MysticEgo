using Models.Commands.SignalR.Hub;

namespace MysticEgo.Distributed;

// Only registered with the explicit scoped peer pilot. No legacy admission cache/fallback.
public sealed class ScopedExecutionAdmission(ScopedPeerAdmissionClient peer):IExecutionAdmission
{
    public Task<bool> AllowAsync(Guid clientId,CancellationToken ct)=>peer.Allow(clientId,ct);
}
