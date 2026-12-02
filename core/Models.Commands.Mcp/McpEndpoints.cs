using Microsoft.AspNetCore.Builder;

namespace Models.Commands.Mcp;

/// <summary>Legacy unrestricted transport is intentionally unavailable. Use a typed,
/// authenticated domain controller with a tool allowlist and current authorization.
/// Registering the dispatcher is not authorization to expose its capability catalog.</summary>
public static class McpEndpoints
{
    [Obsolete("Unrestricted MCP transport is disabled. Use an authorized domain controller.")]
    public static void MapMcpEndpoints(this WebApplication app,string route="/mcp")
        =>throw new InvalidOperationException("Unrestricted MCP transport is disabled.");
}
