using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Models.Commands.SignalR.Hub;
using Models.Commands.SignalR;
using Npgsql;

namespace MysticEgo.Distributed;

/// <summary>Trusted Global/Local host adapter. A dedicated database login is bound
/// to the configured parent topology in the independent store. Never provision on Agent.</summary>
public interface IExecutionConsumeStore
{
    Task<bool> ConsumeAsync(Guid installation,Guid execution,CancellationToken ct);
    Task<bool> ConsumeBoundAsync(Guid installation,Guid execution,string digest,CancellationToken ct)=>Task.FromResult(false);
    Task<bool> CancelAsync(Guid installation,Guid execution,CancellationToken ct)=>Task.FromResult(false);
}
public sealed class ExecutionAuthorityHost: IExecutionDispatchGate,IExecutionConsumeStore,IAsyncDisposable
{
    private readonly NpgsqlDataSource store;
    public ExecutionAuthorityHost(string connectionFile)
    {
        if(!Path.IsPathFullyQualified(connectionFile))throw new InvalidOperationException("Absolute authority connection file required.");
        var connection=new NpgsqlConnectionStringBuilder(File.ReadAllText(connectionFile).Trim());
        if(connection.SslMode!=SslMode.VerifyFull)
            throw new InvalidOperationException("Independent execution authority requires PostgreSQL VerifyFull TLS.");
        store=NpgsqlDataSource.Create(connection.ConnectionString);
    }
    private async Task<bool> Call(string sql,Guid installation,Guid execution,CancellationToken ct,string? digest=null)
    {
        if(installation==Guid.Empty||execution==Guid.Empty)return false;
        await using var cmd=store.CreateCommand(sql);
        cmd.CommandTimeout=3;
        cmd.Parameters.AddWithValue("installation",installation);
        cmd.Parameters.AddWithValue("execution",execution);
        if(digest is not null)cmd.Parameters.AddWithValue("digest",digest);
        return (await cmd.ExecuteScalarAsync(ct)) switch
        {true=>true,false=>false,_=>throw new InvalidOperationException("Invalid independent authority result.")};
    }
    public Task<bool> RegisterAsync(Guid clientId,Guid executionId,CancellationToken ct)
        =>Task.FromResult(false);
    public Task<bool> ConsumeAsync(Guid installation,Guid execution,CancellationToken ct)=>Task.FromResult(false);
    public Task<bool> RegisterBoundAsync(Guid clientId,Guid executionId,string digest,CancellationToken ct)
        =>ExecutionRequestBinding.ValidDigest(digest)?Call("SELECT execution_authority.register_bound_dispatch(@installation,@execution,@digest)",clientId,executionId,ct,digest):Task.FromResult(false);
    public Task<bool> ConsumeBoundAsync(Guid installation,Guid execution,string digest,CancellationToken ct)
        =>ExecutionRequestBinding.ValidDigest(digest)?Call("SELECT execution_authority.consume_bound_dispatch(@installation,@execution,@digest)",installation,execution,ct,digest):Task.FromResult(false);
    public Task<bool> CancelAsync(Guid installation,Guid execution,CancellationToken ct)
        =>Call("SELECT execution_authority.cancel_bound_dispatch(@installation,@execution)",installation,execution,ct);
    public ValueTask DisposeAsync()=>store.DisposeAsync();
}

[ApiController,Authorize]
[Route("api/v1/execution-authority/installations/{installation:guid}/executions/{execution:guid}")]
public sealed class ExecutionAuthorityController(NodeOptions node):ControllerBase
{
    [HttpPost("consume"),Models.Commands.SkipTool]
    [RequestSizeLimit(0)]
    public Task<IActionResult> Consume(Guid installation,Guid execution,CancellationToken ct)
        =>Perform(installation,execution,false,ct);

    [HttpPost("cancel"),Models.Commands.SkipTool]
    [RequestSizeLimit(0)]
    public Task<IActionResult> Cancel(Guid installation,Guid execution,CancellationToken ct)
        =>Perform(installation,execution,true,ct);

    private async Task<IActionResult> Perform(Guid installation,Guid execution,bool cancel,CancellationToken ct)
    {
        Response.Headers.CacheControl="no-store";
        if(!node.RequireExecutionAuthority||node.Kind is not (NodeKind.Global or NodeKind.Local))
            return NotFound();
        if(installation==Guid.Empty||execution==Guid.Empty)return BadRequest();
        var live=await LiveDeviceBoundary.CheckRequiredAsync(HttpContext,installation,"agent",node.AuthUrl,ct);
        if(live!=LiveSessionResult.Active)
            return StatusCode(live==LiveSessionResult.Rejected?401:503);
        try
        {
            // No direct database access or dispatch registration is exposed to the device.
            var authority=HttpContext.RequestServices.GetRequiredService<IExecutionConsumeStore>();
            if(cancel)return await authority.CancelAsync(installation,execution,ct)?NoContent():Conflict();
            var headers=Request.Headers["X-Mystic-Execution-Digest"];
            if(headers.Count!=1||!ExecutionRequestBinding.ValidDigest(headers[0]))return BadRequest();
            return await authority.ConsumeBoundAsync(installation,execution,headers[0]!,ct)?NoContent():Conflict();
        }
        catch(PostgresException ex) when(ex.SqlState=="42501"){return Forbid();}
        catch(Exception) when(!ct.IsCancellationRequested){return StatusCode(503);}
    }
}
