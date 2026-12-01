using System.Security.Cryptography;
using System.Text.Json;

namespace Models.Commands.SignalR;

/// <summary>Versioned wire commitment, using the existing System.Text.Json contract.
/// Preserve JSON property/array order; different wire representations may be refused.
/// The dispatcher sends a detached snapshot, never the caller's mutable argument dictionary.
/// No raw command/argument data is persisted in the independent store.</summary>
public static class ExecutionRequestBinding
{
    private static readonly JsonSerializerOptions Options=ContractsJsonOptions.Create();
    public static bool ValidDigest(string? digest)=>digest is {Length:64}&&digest.All(c=>c is >= '0' and <= '9' or >= 'A' and <= 'F');
    private static byte[] Encode(CommandExecutionRequest request)
    {
        if(request.ExecutionId==Guid.Empty||request.CommandId.IsEmpty||request.RawArgs is null||
            request.IssuedAt.Kind!=DateTimeKind.Utc||request.TimeoutSeconds is <=0)
            throw new ArgumentException("Invalid bound execution request.");
        var payload=JsonSerializer.SerializeToUtf8Bytes(request,Options);
        if(payload.Length>256*1024)throw new ArgumentException("Bound execution payload too large.");
        return payload;
    }
    public static CommandExecutionRequest Freeze(CommandExecutionRequest request)
        =>JsonSerializer.Deserialize<CommandExecutionRequest>(Encode(request),Options)
            ??throw new InvalidOperationException("Invalid execution wire request.");
    public static string Digest(CommandExecutionRequest request)
    {
        using var hash=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        hash.AppendData("mysticego.execution-request.v1\n"u8);
        hash.AppendData(Encode(request));
        return Convert.ToHexString(hash.GetHashAndReset());
    }
}
