namespace MysticEgo.Distributed;

/// <summary>Last cooperative cancellation checkpoint before a native side effect.
/// Does not make cancellation atomic with OS input or undo a completed action.</summary>
public static class AgentEffectBoundary
{
    public static T Invoke<T>(CancellationToken ct,Func<T> effect)
    {
        ct.ThrowIfCancellationRequested();
        return effect();
    }
}
