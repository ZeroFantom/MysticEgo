using Models.Commands.SignalR.Clients;
using Npgsql;

namespace MysticEgo.Distributed;

/// <summary>Internal trusted service adapter. Do not distribute independent database
/// credentials to agents. Provision a separate authority database and a restricted
/// writer role explicitly; no DDL or reset performed by runtime.</summary>
public sealed class PostgresExecutionReservationAuthority(
    NpgsqlDataSource independentStore,Guid installation):IExecutionReservationAuthority
{
    public async Task<bool> TryConsumeAsync(Guid executionId,CancellationToken ct)
    {
        if(installation==Guid.Empty||executionId==Guid.Empty)
            throw new InvalidOperationException("Fixed installation and execution ID required.");
        await using var cmd=independentStore.CreateCommand(
            "SELECT execution_authority.consume(@installation,@execution)");
        cmd.CommandTimeout=3;
        cmd.Parameters.AddWithValue("installation",installation);
        cmd.Parameters.AddWithValue("execution",executionId);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {
            true=>true,
            false=>false,
            _=>throw new InvalidOperationException("Invalid execution authority response.")
        };
    }
}
