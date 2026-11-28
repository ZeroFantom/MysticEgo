using Microsoft.Data.Sqlite;
using System.Text.Json;

namespace MysticEgo.Soul;

/// <summary>Public lore projection, not an audit log. No account, incarnation, quest,
/// provider, raw world/area identifiers or private dialogue are exposed.</summary>
public sealed record WorldChronicleEntry(long Sequence,long Tick,string Title,string Outcome);
public sealed record WorldChroniclePage(IReadOnlyList<WorldChronicleEntry> Entries,long? NextBeforeSequence);

public sealed partial class WorldAuthorityStore
{
    private const int MaxChronicleRows=8192;

    // Invoked only within the transaction that commits the new authoritative snapshot.
    private static bool AppendChronicle(SqliteCommand cmd,SpiritualWorldSnapshot? previous,
        SpiritualWorldSnapshot next,long tick,long revision)
    {
        var old=(previous?.WorldEvents??[]).ToDictionary(e=>e.Definition.EventId,StringComparer.Ordinal);
        // No backfill of unchanged historical state. Terminal events cannot disappear or
        // regress through full-snapshot publication, and their definition remains immutable.
        var incoming=next.WorldEvents.ToDictionary(e=>e.Definition.EventId,StringComparer.Ordinal);
        foreach(var prior in old.Values)
        {
            if(!incoming.TryGetValue(prior.Definition.EventId,out var current)||current.Definition!=prior.Definition||
                ((prior.Phase is WorldEventPhase.Resolved or WorldEventPhase.Expired)&&current!=prior)||
                (prior.Phase==WorldEventPhase.Active&&current.Phase==WorldEventPhase.Scheduled))
                return false;
        }
        foreach(var entry in next.WorldEvents)
        {
            if(!entry.Definition.PublishChronicle||entry.Phase==WorldEventPhase.Scheduled||
                (old.TryGetValue(entry.Definition.EventId,out var prior)&&prior.Phase==entry.Phase))continue;
            // The tick describes the observed transition, not an invented historical date.
            cmd.Parameters.Clear();
            cmd.CommandText="SELECT COUNT(*) FROM world_chronicle";
            if(Convert.ToInt64(cmd.ExecuteScalar())>=MaxChronicleRows)return false;
            cmd.CommandText="""
                INSERT INTO world_chronicle(world,event_id,title,from_area,to_area,phase,tick,revision)
                VALUES($world,$event,$title,$from,$to,$phase,$tick,$revision)
                ON CONFLICT(world,event_id,phase) DO NOTHING
                """;
            var d=entry.Definition;
            cmd.Parameters.AddWithValue("$world",d.WorldId);cmd.Parameters.AddWithValue("$event",d.EventId);
            cmd.Parameters.AddWithValue("$title",d.Title);cmd.Parameters.AddWithValue("$from",d.FromArea);
            cmd.Parameters.AddWithValue("$to",d.ToArea);cmd.Parameters.AddWithValue("$phase",(int)entry.Phase);
            cmd.Parameters.AddWithValue("$tick",tick);cmd.Parameters.AddWithValue("$revision",revision);
            if(cmd.ExecuteNonQuery()!=1)return false;
        }
        return true;
    }

    // Trusted caller supplies an already-authorized world. Never expose an arbitrary
    // client-supplied world selector. No need for live presence for historical public lore.
    public WorldChroniclePage ReadChronicle(string world,long? beforeSequence=null,int limit=20)
    {
        if(string.IsNullOrWhiteSpace(world)||world.Length>256||world.Any(char.IsControl)||
            limit is <1 or >50||beforeSequence is <=0)return new([],null);
        using var db=Open(path,SqliteOpenMode.ReadOnly);
        using var cmd=db.CreateCommand();
        return QueryChronicle(cmd,world,null,beforeSequence,limit);
    }

    // Local lore knowledge is explicitly opted into by the NPC's approved profile.
    // Resolve exact NPC identity and current area inside the same read transaction.
    // This is a trusted adapter contract; it is not a public lookup or inference call.
    public IReadOnlyList<WorldChronicleEntry> ReadNpcChronicle(string npcId,int limit=6)
    {
        if(string.IsNullOrWhiteSpace(npcId)||npcId.Length>256||limit is <1 or >8)return [];
        using var db=Open(path,SqliteOpenMode.ReadOnly);
        using var tx=db.BeginTransaction(deferred:true);
        using var cmd=db.CreateCommand();cmd.Transaction=tx;
        cmd.CommandText="SELECT payload FROM world_authority WHERE singleton=1";
        if(cmd.ExecuteScalar() is not byte[] bytes||bytes.Length>WorldPresenceFeedReader.MaxBytes)return [];
        var feed=JsonSerializer.Deserialize<WorldPresenceFeed>(bytes,WorldPresenceFeedReader.Json);
        var now=clock.GetUtcNow();
        if(feed is null||feed.PublishedUtc<=now.AddSeconds(-15)||feed.PublishedUtc>now.AddSeconds(2)||
            WorldPresenceFeedReader.Validate(feed.Snapshot,clock) is null)return [];
        var npc=feed.Snapshot.Placements.SingleOrDefault(p=>p.Presence.EntityId==npcId&&
            p.Presence.Kind==SpiritualParticipantKind.Npc&&p.AccountId is null);
        if(npc is null||!feed.Snapshot.NpcProfiles.Any(p=>p.EntityId==npcId&&p.RecallLocalChronicle))return [];
        return QueryChronicle(cmd,npc.Presence.WorldId,npc.Presence.AreaId,null,limit).Entries;
    }

    /// <summary>Trusted world-scoped legacy. History remains readable without live presence.
    /// Pre-era records stay unclassified; no fabricated attribution to the founding era.</summary>
    public IReadOnlyList<WorldEraView> ReadWorldEras(string world)
    {
        if(string.IsNullOrWhiteSpace(world)||world.Length>256)return [];
        var state=Current();
        if(state is null||!WorldEraPolicy.Validate(state.Feed.Snapshot.WorldEras))return [];
        return state.Feed.Snapshot.WorldEras.Where(e=>e.Definition.WorldId==world)
            .OrderBy(e=>e.Definition.Ordinal).Select(e=>new WorldEraView(e.Definition.Ordinal,e.Definition.Title,
                e.StartedTick,e.EndedTick)).ToArray();
    }

    public WorldChroniclePage ReadEraChronicle(string world,int ordinal,long? beforeSequence=null,int limit=20)
    {
        if(string.IsNullOrWhiteSpace(world)||world.Length>256||ordinal<1||limit is <1 or >50||beforeSequence is <=0)
            return new([],null);
        using var db=Open(path,SqliteOpenMode.ReadOnly);
        using var tx=db.BeginTransaction(deferred:true);
        using var cmd=db.CreateCommand();cmd.Transaction=tx;
        cmd.CommandText="SELECT payload FROM world_authority WHERE singleton=1";
        if(cmd.ExecuteScalar() is not byte[] bytes||bytes.Length>WorldPresenceFeedReader.MaxBytes)return new([],null);
        var feed=JsonSerializer.Deserialize<WorldPresenceFeed>(bytes,WorldPresenceFeedReader.Json);
        if(feed is null||!WorldEraPolicy.Validate(feed.Snapshot.WorldEras))return new([],null);
        var era=feed.Snapshot.WorldEras.SingleOrDefault(e=>e.Definition.WorldId==world&&e.Definition.Ordinal==ordinal);
        if(era is null)return new([],null);
        return QueryChronicle(cmd,world,null,beforeSequence,limit,era.StartedRevision,era.EndedRevision);
    }

    // One read transaction for presence, private quest projection and published world lore.
    // No arbitrary world selector, no database creation and no fallback to another world.
    internal static WorldPresenceRead ReadPlayerJourney(string path,Guid account,TimeProvider clock)
    {
        using var db=Open(path,SqliteOpenMode.ReadOnly);
        using var tx=db.BeginTransaction(deferred:true);
        using var cmd=db.CreateCommand();cmd.Transaction=tx;
        cmd.CommandText="SELECT length(payload),payload,revision FROM world_authority WHERE singleton=1 AND revision>0";
        WorldPresenceFeed? feed;long revision;
        using(var row=cmd.ExecuteReader())
        {
            if(!row.Read()||row.IsDBNull(0)||row.GetInt64(0) is <=0 or >WorldPresenceFeedReader.MaxBytes)
                return new(false,null,0);
            feed=JsonSerializer.Deserialize<WorldPresenceFeed>((byte[])row.GetValue(1),WorldPresenceFeedReader.Json);revision=row.GetInt64(2);
        }
        var view=new WorldPresenceFeedReader(clock).Project(feed,account);
        if(!view.SnapshotAvailable||view.Presence is null||feed is null)return view;
        var entity=feed.Snapshot.ActiveEmbodiments.SingleOrDefault(a=>a.AccountId==account)?.EntityId;
        var placement=feed.Snapshot.Placements.SingleOrDefault(p=>p.AccountId==account&&p.Presence.EntityId==entity);
        if(placement is null)return view;
        var lore=QueryChronicle(cmd,placement.Presence.WorldId,null,null,8).Entries;
        var journey=PlayerWorldJourneyProjection.Project(feed,account,revision,lore);
        var remaining=(int)Math.Floor((feed.PublishedUtc.AddSeconds(15)-clock.GetUtcNow()).TotalSeconds);
        return remaining>0?view with {Journey=journey,FreshForSeconds=Math.Min(view.FreshForSeconds,remaining)}:new(false,null,0);
    }

    private static WorldChroniclePage QueryChronicle(SqliteCommand cmd,string world,string? area,long? before,int limit,
        long? fromRevision=null,long? toRevision=null)
    {
        cmd.Parameters.Clear();
        cmd.CommandText="""
            SELECT sequence,tick,title,phase FROM world_chronicle
            WHERE world=$world AND ($area IS NULL OR from_area=$area OR to_area=$area)
                AND ($before IS NULL OR sequence<$before)
                AND ($from IS NULL OR revision>=$from) AND ($to IS NULL OR revision<$to)
            ORDER BY sequence DESC LIMIT $limit
            """;
        cmd.Parameters.AddWithValue("$world",world);cmd.Parameters.AddWithValue("$area",(object?)area??DBNull.Value);
        cmd.Parameters.AddWithValue("$before",(object?)before??DBNull.Value);cmd.Parameters.AddWithValue("$limit",limit+1);
        cmd.Parameters.AddWithValue("$from",(object?)fromRevision??DBNull.Value);
        cmd.Parameters.AddWithValue("$to",(object?)toRevision??DBNull.Value);
        using var rows=cmd.ExecuteReader();var result=new List<WorldChronicleEntry>();
        while(rows.Read())
        {
            var outcome=(WorldEventPhase)rows.GetInt32(3) switch
            {
                WorldEventPhase.Active=>"passage_closed",
                WorldEventPhase.Resolved=>"passage_restored_by_players",
                WorldEventPhase.Expired=>"restriction_expired",
                _=>throw new InvalidDataException("Invalid chronicle phase.")
            };
            result.Add(new(rows.GetInt64(0),rows.GetInt64(1),rows.GetString(2),outcome));
        }
        var more=result.Count>limit;
        if(more)result.RemoveAt(result.Count-1);
        return new(result.AsReadOnly(),more?result[^1].Sequence:null);
    }
}
