using System.Text.Json;
using System.Text.Json.Serialization;

namespace MysticEgo.Soul;

/// <summary>Local read-only interchange contract. OS permissions must restrict writes to
/// a trusted simulation writer. Never accept a browser/upload path or reuse an old snapshot.</summary>
public sealed record WorldPresenceFeed(DateTimeOffset PublishedUtc,SpiritualWorldSnapshot Snapshot)
{
    // Logical simulation time, not wall-clock time. Legacy snapshots start at zero.
    public long SimulationTick {get;init;}
}
public sealed record WorldPresenceRead(bool SnapshotAvailable,SpiritualPresenceView? Presence,int FreshForSeconds)
{
    public PlayerWorldJourney? Journey {get;init;}
    public bool QuestActionsAvailable {get;init;}
}

public sealed class WorldPresenceFeedReader(TimeProvider clock)
{
    internal static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web)
    {
        MaxDepth=16,UnmappedMemberHandling=JsonUnmappedMemberHandling.Disallow,
        AllowDuplicateProperties=false
    };
    internal const int MaxBytes=1024*1024;
    private static WorldPresenceRead Unavailable()=>new(false,null,0);
    public async Task<WorldPresenceRead> Read(string? path,Guid account,CancellationToken ct=default)
    {
        if(account==Guid.Empty||string.IsNullOrWhiteSpace(path)||!Path.IsPathFullyQualified(path))return Unavailable();
        try
        {
            // Writer must atomically replace a regular file in a private directory.
            await using var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete,
                4096,FileOptions.Asynchronous|FileOptions.SequentialScan);
            if(file.Length is <=0 or >MaxBytes)return Unavailable();
            var bytes=new byte[(int)file.Length];
            await file.ReadExactlyAsync(bytes,ct);
            if(file.ReadByte()!=-1)return Unavailable();
            return Project(JsonSerializer.Deserialize<WorldPresenceFeed>(bytes,Json),account);
        }
        catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or JsonException or ArgumentException or
            InvalidOperationException or NullReferenceException or NotSupportedException){return Unavailable();}
    }
    internal static SpiritualCommunicationGateway? Validate(SpiritualWorldSnapshot? snapshot,TimeProvider clock)
    {
        if(snapshot is null||snapshot.Placements is null||snapshot.ActiveEmbodiments is null||
            snapshot.Permissions is null||snapshot.Friendships is null||snapshot.ContactLabels is null||
            snapshot.AreaLabels is null||snapshot.NpcProfiles is null||
            snapshot.Placements.Count>2048||snapshot.ActiveEmbodiments.Count>1024||
            snapshot.Permissions.Count>8192||snapshot.Friendships.Count>8192||
            snapshot.ContactLabels.Count>2048||snapshot.AreaLabels.Count>2048||
            snapshot.NpcProfiles.Count>2048||snapshot.NpcInitiativeConsents is null||snapshot.NpcInitiativeConsents.Count>2048||snapshot.NpcRelationships is null||
            snapshot.NpcRelationships.Count>NpcRelationshipPolicy.MaxRelationships||snapshot.NpcRelationshipReceipts is null||
            snapshot.NpcRelationshipReceipts.Count>NpcRelationshipPolicy.MaxReceipts||snapshot.NpcVisitQuests is null||
            snapshot.NpcVisitQuests.Count>NpcVisitQuestPolicy.MaxQuests||snapshot.CollectiveQuests is null||
            snapshot.CollectiveQuests.Count>CollectiveQuestPolicy.MaxQuests||snapshot.WorldEvents is null||
            snapshot.WorldEvents.Count>WorldEventPolicy.MaxEvents||!WorldEraPolicy.Validate(snapshot.WorldEras))return null;
        var gateway=new SpiritualCommunicationGateway(clock);
        return gateway.TryPublish(gateway.Revision,snapshot,out _)?gateway:null;
    }

    internal WorldPresenceRead Project(WorldPresenceFeed? feed,Guid account)
    {
        if(account==Guid.Empty||feed is null||!Fresh(feed.PublishedUtc)||
            Validate(feed.Snapshot,clock) is not { } gateway)return Unavailable();
        var result=gateway.ReadPresence(account);
        if(!Fresh(feed.PublishedUtc))return Unavailable();
        var remaining=(int)Math.Floor((feed.PublishedUtc.AddSeconds(15)-clock.GetUtcNow()).TotalSeconds);
        return remaining>0?new(true,result,Math.Min(remaining,15)):Unavailable();
    }

    // Explicit authority DB selection never falls back to the legacy file on error.
    public async Task<WorldPresenceRead> ReadConfigured(string? authorityPath,string? legacyPath,Guid account,CancellationToken ct=default)
    {
        if(authorityPath is null)return await Read(legacyPath,account,ct);
        if(account==Guid.Empty||!Path.IsPathFullyQualified(authorityPath))return Unavailable();
        try
        {
            ct.ThrowIfCancellationRequested();
            return WorldAuthorityStore.ReadPlayerJourney(authorityPath,account,clock);
        }
        catch(Exception ex) when(ex is Microsoft.Data.Sqlite.SqliteException or IOException or UnauthorizedAccessException or
            JsonException or ArgumentException or InvalidOperationException or NullReferenceException or NotSupportedException)
        {return Unavailable();}
    }

    private bool Fresh(DateTimeOffset published)
    {
        var now=clock.GetUtcNow();
        return published<=now.AddSeconds(2)&&published>now.AddSeconds(-15);
    }
}
