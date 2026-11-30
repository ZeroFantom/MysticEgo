using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MysticEgo.Api.Orchestra;

/// <summary>Local deployment declaration, not proof of enrollment or federation trust.
/// A studio is an administrative domain; an instance is one Orchestra process/node.
/// Never classify a peer using its self-reported identifiers.</summary>
public sealed record StudioTopology(Guid? StudioId,Guid? InstanceId,Guid? PrimaryInstanceId,string Role)
{
    public bool Configured=>StudioId.HasValue;
    public bool ReplicaSupported=>false;

    public static StudioTopology Read(IConfiguration config)
    {
        var values=new[]{config["Studio:Id"],config["Studio:InstanceId"],config["Studio:PrimaryInstanceId"],config["Studio:Role"]};
        if(values.All(string.IsNullOrWhiteSpace))return new(null,null,null,"legacy-unclassified");
        if(!Guid.TryParse(values[0],out var studio)||studio==Guid.Empty||
           !Guid.TryParse(values[1],out var instance)||instance==Guid.Empty||
           !Guid.TryParse(values[2],out var primary)||primary==Guid.Empty||
           studio==instance||studio==primary)
            throw new InvalidOperationException("Studio topology requires separate nonempty studio and instance identifiers.");
        var role=values[3];
        if(role is not ("primary" or "replica")||(role=="primary")!=(instance==primary))
            throw new InvalidOperationException("Studio role and primary instance binding do not match.");
        return new(studio,instance,primary,role);
    }

    /// <summary>Fail closed before starting hosted writers. Replica activation needs authenticated enrollment,
    /// shared state and fencing, none of which this declaration implements.</summary>
    public void EnsureRunnable()
    {
        if(Role=="replica")throw new InvalidOperationException(
            "Orchestra replica runtime is not implemented. Do not start a second writer; configure a fenced standby outside the service.");
    }

    public void ValidateNode(string nodeId)
    {
        if(Configured&&(!Guid.TryParse(nodeId,out var node)||node!=InstanceId))
            throw new InvalidOperationException("Studio instance ID must match the local Orchestra node ID.");
    }
}

[ApiController,Authorize(Policy="operator"),Route("api/v1/orchestra/studio-topology")]
[ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class StudioTopologyController(StudioTopology topology,DevelopmentTeam team):ControllerBase
{
    [HttpGet]
    public IActionResult Get()=>team.IsOwner(User)?Ok(topology):Forbid();
}
