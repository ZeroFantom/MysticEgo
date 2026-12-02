namespace Models.Commands.SignalR;

/// <summary>
/// Что сервер может вызвать на клиенте.
/// </summary>
public interface IAgentClient
{
    Task<CommandExecutionResult> ExecuteCommand(CommandExecutionRequest request);
    // Best-effort cancellation request, not proof of stopped side effects.
    Task CancelExecution(Guid executionId) => throw new NotSupportedException("Agent cancellation not implemented.");
    Task<ExecutionCancellationReceipt> CancelExecutionConfirmed(Guid executionId)
        => throw new NotSupportedException("Confirmed Agent cancellation not implemented.");
    Task RequestCapabilities();
    Task UpdateConfiguration(ConfigurationUpdate update);
}