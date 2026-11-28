using Microsoft.Data.Sqlite;
using System.Text.Json;

namespace MysticEgo.Soul;

public sealed record WorldAuthorityRevision(long Revision,WorldPresenceFeed Feed);

/// <summary>Durable single-world authority contract. Only a trusted simulation writer may construct
/// and publish; no HTTP/MCP or player mutation endpoint. Full snapshots are authoritative: an absent
/// entity is retired forever, not temporarily unloaded. Use a private local SQLite database.</summary>
public sealed partial class WorldAuthorityStore
{
    private readonly string path;
    private readonly TimeProvider clock;
    private const int MaxIdentities=65536;
    public WorldAuthorityStore(string path,TimeProvider clock)
    {
        if(!Path.IsPathFullyQualified(path))throw new ArgumentException("Absolute authority path required.");
        this.path=path;this.clock=clock;
        using var db=Open(path,SqliteOpenMode.ReadWriteCreate);
        using var cmd=db.CreateCommand();
        cmd.CommandText="""
            CREATE TABLE IF NOT EXISTS world_authority (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                revision INTEGER NOT NULL CHECK(revision>=0),
                payload BLOB NULL
            );
            INSERT INTO world_authority(singleton,revision,payload) VALUES(1,0,NULL) ON CONFLICT(singleton) DO NOTHING;
            CREATE TABLE IF NOT EXISTS world_entity_lifetimes (
                entity TEXT PRIMARY KEY,
                world TEXT NOT NULL,
                kind INTEGER NOT NULL,
                owner TEXT NULL,
                retired INTEGER NOT NULL CHECK(retired IN (0,1))
            );
            CREATE TABLE IF NOT EXISTS world_npc_initiatives (
                id TEXT PRIMARY KEY, account TEXT NOT NULL, player TEXT NOT NULL, npc TEXT NOT NULL,
                world TEXT NOT NULL, rule TEXT NOT NULL, text TEXT NOT NULL, created TEXT NOT NULL,
                tick INTEGER NOT NULL, UNIQUE(account,player,npc,rule)
            );
            CREATE INDEX IF NOT EXISTS world_npc_initiatives_account ON world_npc_initiatives(account,created);
            CREATE INDEX IF NOT EXISTS world_npc_initiatives_tick ON world_npc_initiatives(tick);
            CREATE TABLE IF NOT EXISTS world_chronicle (
                sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                world TEXT NOT NULL, event_id TEXT NOT NULL,
                title TEXT NOT NULL, from_area TEXT NOT NULL, to_area TEXT NOT NULL,
                phase INTEGER NOT NULL CHECK(phase BETWEEN 1 AND 3),
                tick INTEGER NOT NULL CHECK(tick>=0),
                revision INTEGER NOT NULL CHECK(revision>0),
                UNIQUE(world,event_id,phase)
            );
            CREATE INDEX IF NOT EXISTS world_chronicle_world ON world_chronicle(world,sequence);
            """;
        cmd.ExecuteNonQuery();
    }

    private static SqliteConnection Open(string path,SqliteOpenMode mode)
    {
        var db=new SqliteConnection(new SqliteConnectionStringBuilder{
            DataSource=path,Mode=mode,Pooling=false,DefaultTimeout=3}.ToString());
        db.Open();return db;
    }

    /// <summary>Read-only; never creates or repairs storage. Internal full state is not a client DTO.</summary>
    public static WorldAuthorityRevision? ReadCurrent(string path)
    {
        if(!Path.IsPathFullyQualified(path))throw new ArgumentException("Absolute authority path required.");
        using var db=Open(path,SqliteOpenMode.ReadOnly);
        using var cmd=db.CreateCommand();
        cmd.CommandText="SELECT revision,length(payload),payload FROM world_authority WHERE singleton=1";
        using var rows=cmd.ExecuteReader();
        if(!rows.Read()||rows.GetInt64(0)<=0||rows.IsDBNull(1)||rows.GetInt64(1) is <=0 or >WorldPresenceFeedReader.MaxBytes)return null;
        var payload=(byte[])rows.GetValue(2);
        var feed=JsonSerializer.Deserialize<WorldPresenceFeed>(payload,WorldPresenceFeedReader.Json);
        return feed is null?null:new(rows.GetInt64(0),feed);
    }

    internal WorldAuthorityRevision? Current()=>ReadCurrent(path);

    /// <summary>Trusted running host only. Advance logical time and renew freshness of the
    /// same state revision. A stale host cannot renew a changed world. Never call on startup
    /// merely because an old database exists.</summary>
    internal bool TryTick(long expected)
    {
        if(expected<=0)return false;
        using var db=Open(path,SqliteOpenMode.ReadWrite);
        using var tx=db.BeginTransaction(deferred:false);
        using var cmd=db.CreateCommand();cmd.Transaction=tx;
        cmd.CommandText="SELECT payload FROM world_authority WHERE singleton=1 AND revision=$revision";
        cmd.Parameters.AddWithValue("$revision",expected);
        if(cmd.ExecuteScalar() is not byte[] bytes||bytes.Length>WorldPresenceFeedReader.MaxBytes)return false;
        var feed=JsonSerializer.Deserialize<WorldPresenceFeed>(bytes,WorldPresenceFeedReader.Json);
        var now=clock.GetUtcNow().ToUniversalTime();
        if(feed is null||feed.SimulationTick<0||feed.SimulationTick==long.MaxValue||
            feed.PublishedUtc<=now.AddSeconds(-15)||feed.PublishedUtc>now||
            WorldPresenceFeedReader.Validate(feed.Snapshot,clock) is null)return false;
        var updated=JsonSerializer.SerializeToUtf8Bytes(feed with {PublishedUtc=now,
            SimulationTick=feed.SimulationTick+1},WorldPresenceFeedReader.Json);
        if(updated.Length>WorldPresenceFeedReader.MaxBytes)return false;
        cmd.CommandText="UPDATE world_authority SET payload=$payload WHERE singleton=1 AND revision=$revision";
        cmd.Parameters.AddWithValue("$payload",updated);
        if(cmd.ExecuteNonQuery()!=1)return false;
        tx.Commit();return true;
    }

    // Same database transaction as world state, so a move/revoke cannot slip between
    // validation and committing this private in-world inbox entry.
    internal bool TryInitiative(long expected,NpcInitiativeRule rule)
    {
        if(expected<=0||!NpcInitiativePlanner.Valid(rule))return false;
        using var db=Open(path,SqliteOpenMode.ReadWrite);
        using var tx=db.BeginTransaction(deferred:false);
        using var cmd=db.CreateCommand();cmd.Transaction=tx;
        cmd.CommandText="SELECT payload FROM world_authority WHERE singleton=1 AND revision=$revision";
        cmd.Parameters.AddWithValue("$revision",expected);
        if(cmd.ExecuteScalar() is not byte[] bytes||bytes.Length>WorldPresenceFeedReader.MaxBytes)return false;
        var feed=JsonSerializer.Deserialize<WorldPresenceFeed>(bytes,WorldPresenceFeedReader.Json);
        var now=clock.GetUtcNow().ToUniversalTime();
        if(feed is null||feed.SimulationTick<0||feed.PublishedUtc<=now.AddSeconds(-15)||feed.PublishedUtc>now||
            WorldPresenceFeedReader.Validate(feed.Snapshot,clock) is null)return false;
        // Only one global initiative per logical tick; bounded durable inbox, no auto-pruning
        // that could revive one-time rules or bypass cooldown.
        cmd.Parameters.Clear();
        cmd.CommandText="SELECT COUNT(*),COALESCE(SUM(CASE WHEN tick=$tick THEN 1 ELSE 0 END),0) FROM world_npc_initiatives";
        cmd.Parameters.AddWithValue("$tick",feed.SimulationTick);
        using(var rows=cmd.ExecuteReader())
        {rows.Read();if(rows.GetInt64(0)>=8192||rows.GetInt64(1)>0)return false;}
        foreach(var target in NpcInitiativePlanner.Targets(feed.Snapshot,rule))
        {
            cmd.Parameters.Clear();
            cmd.CommandText="""
                INSERT INTO world_npc_initiatives(id,account,player,npc,world,rule,text,created,tick)
                SELECT $id,$account,$player,$npc,$world,$rule,$text,$now,$tick
                WHERE NOT EXISTS(SELECT 1 FROM world_npc_initiatives WHERE account=$account AND created>$cutoff)
                ON CONFLICT(account,player,npc,rule) DO NOTHING
                """;
            cmd.Parameters.AddWithValue("$id",Guid.NewGuid().ToString("D"));
            cmd.Parameters.AddWithValue("$account",target.AccountId.ToString("D"));
            cmd.Parameters.AddWithValue("$player",target.PlayerId);cmd.Parameters.AddWithValue("$npc",rule.NpcId);
            cmd.Parameters.AddWithValue("$world",rule.WorldId);cmd.Parameters.AddWithValue("$rule",rule.RuleId);
            cmd.Parameters.AddWithValue("$text",rule.Text);cmd.Parameters.AddWithValue("$now",now.ToString("O"));
            cmd.Parameters.AddWithValue("$cutoff",now.AddMinutes(-10).ToString("O"));
            cmd.Parameters.AddWithValue("$tick",feed.SimulationTick);
            if(cmd.ExecuteNonQuery()==1){tx.Commit();return true;}
        }
        return false;
    }

    /// <summary>Trusted caller only. Owner-scoped private inbox for the currently active
    /// incarnation; history survives movement. No external messaging delivery.</summary>
    public IReadOnlyList<SpiritualHistoryItem> InitiativeHistory(Guid account,int limit=20)
    {
        if(account==Guid.Empty||limit is <1 or >50)return [];
        using var db=Open(path,SqliteOpenMode.ReadOnly);
        using var tx=db.BeginTransaction(deferred:true);
        using var cmd=db.CreateCommand();cmd.Transaction=tx;
        cmd.CommandText="SELECT payload FROM world_authority WHERE singleton=1";
        if(cmd.ExecuteScalar() is not byte[] bytes||bytes.Length>WorldPresenceFeedReader.MaxBytes)return [];
        var feed=JsonSerializer.Deserialize<WorldPresenceFeed>(bytes,WorldPresenceFeedReader.Json);
        var now=clock.GetUtcNow();
        if(feed is null||feed.PublishedUtc<=now.AddSeconds(-15)||feed.PublishedUtc>now.AddSeconds(2)||
            WorldPresenceFeedReader.Validate(feed.Snapshot,clock) is null)return [];
        var entity=feed.Snapshot.ActiveEmbodiments.SingleOrDefault(x=>x.AccountId==account)?.EntityId;
        if(entity is null)return [];
        cmd.CommandText="SELECT id,text,created FROM world_npc_initiatives WHERE account=$account AND player=$player ORDER BY created DESC,id LIMIT $limit";
        cmd.Parameters.AddWithValue("$account",account.ToString("D"));cmd.Parameters.AddWithValue("$player",entity);
        cmd.Parameters.AddWithValue("$limit",limit);
        using var rows=cmd.ExecuteReader();var result=new List<SpiritualHistoryItem>();
        while(rows.Read())result.Add(new(Guid.Parse(rows.GetString(0)),"incoming",rows.GetString(1),
            DateTimeOffset.ParseExact(rows.GetString(2),"O",System.Globalization.CultureInfo.InvariantCulture)));
        return result.AsReadOnly();
    }

    private sealed record Lifetime(string World,int Kind,string? Owner,bool Retired);

    /// <summary>Atomic compare-and-swap. The simulation supplies complete placements, active
    /// embodiments, grants, friendships and approved NPC profiles together. A stale writer
    /// cannot overwrite movement or revive permissions. No client-supplied clock.</summary>
    public bool TryPublish(long expected,SpiritualWorldSnapshot snapshot,out long revision)
    {
        revision=expected;
        if(expected<0||expected==long.MaxValue||snapshot is null)return false;
        // Serialize and deserialize before validation, so caller mutations cannot alter the
        // exact payload committed after validation.
        var bytes=JsonSerializer.SerializeToUtf8Bytes(new WorldPresenceFeed(clock.GetUtcNow().ToUniversalTime(),snapshot),
            WorldPresenceFeedReader.Json);
        if(bytes.Length>WorldPresenceFeedReader.MaxBytes)return false;
        var copy=JsonSerializer.Deserialize<WorldPresenceFeed>(bytes,WorldPresenceFeedReader.Json);
        if(copy is null||WorldPresenceFeedReader.Validate(copy.Snapshot,clock) is null)return false;
        using var db=Open(path,SqliteOpenMode.ReadWrite);
        using var tx=db.BeginTransaction(deferred:false);
        using var cmd=db.CreateCommand();cmd.Transaction=tx;
        cmd.CommandText="SELECT revision,payload FROM world_authority WHERE singleton=1";
        long tick=0;
        SpiritualWorldSnapshot? previous=null;
        using(var row=cmd.ExecuteReader())
        {
            if(!row.Read())return false;
            revision=row.GetInt64(0);
            if(revision!=expected)return false;
            if(!row.IsDBNull(1))
            {
                var old=JsonSerializer.Deserialize<WorldPresenceFeed>((byte[])row.GetValue(1),WorldPresenceFeedReader.Json);
                if(old is null||old.SimulationTick<0)return false;
                tick=old.SimulationTick;previous=old.Snapshot;
            }
        }
        if(!WorldEraPolicy.CanPublish(previous,copy.Snapshot,tick,expected+1))return false;
        // Preserve logical time across gameplay mutations, inside the same transaction.
        bytes=JsonSerializer.SerializeToUtf8Bytes(copy with {SimulationTick=tick},WorldPresenceFeedReader.Json);
        if(bytes.Length>WorldPresenceFeedReader.MaxBytes)return false;
        var lifetimes=new Dictionary<string,Lifetime>(StringComparer.Ordinal);
        cmd.CommandText="SELECT entity,world,kind,owner,retired FROM world_entity_lifetimes LIMIT 65537";
        using(var rows=cmd.ExecuteReader())
            while(rows.Read())lifetimes.Add(rows.GetString(0),new(rows.GetString(1),rows.GetInt32(2),
                rows.IsDBNull(3)?null:rows.GetString(3),rows.GetInt32(4)==1));
        if(lifetimes.Count>MaxIdentities)return false;
        var present=new HashSet<string>(StringComparer.Ordinal);
        foreach(var item in copy.Snapshot.Placements)
        {
            var p=item.Presence;present.Add(p.EntityId);
            var next=new Lifetime(p.WorldId,(int)p.Kind,item.AccountId?.ToString("D"),false);
            if(lifetimes.TryGetValue(p.EntityId,out var old))
            {
                if(old!=next)return false; // no reassignment, world transfer or retired identity reuse
            }
            else
            {
                if(lifetimes.Count>=MaxIdentities)return false;
                lifetimes.Add(p.EntityId,next);
                cmd.Parameters.Clear();
                cmd.CommandText="INSERT INTO world_entity_lifetimes(entity,world,kind,owner,retired) VALUES($id,$world,$kind,$owner,0)";
                cmd.Parameters.AddWithValue("$id",p.EntityId);cmd.Parameters.AddWithValue("$world",next.World);
                cmd.Parameters.AddWithValue("$kind",next.Kind);cmd.Parameters.AddWithValue("$owner",(object?)next.Owner??DBNull.Value);
                cmd.ExecuteNonQuery();
            }
        }
        foreach(var (id,old) in lifetimes)
        {
            if(old.Retired||present.Contains(id))continue;
            cmd.Parameters.Clear();cmd.CommandText="UPDATE world_entity_lifetimes SET retired=1 WHERE entity=$id";
            cmd.Parameters.AddWithValue("$id",id);cmd.ExecuteNonQuery();
        }
        // Do not refresh a snapshot that spent too long waiting on the storage lock.
        var now=clock.GetUtcNow();
        if(copy.PublishedUtc<=now.AddSeconds(-15)||copy.PublishedUtc>now.AddSeconds(2))return false;
        cmd.Parameters.Clear();
        cmd.CommandText="UPDATE world_authority SET revision=$next,payload=$payload WHERE singleton=1 AND revision=$expected";
        cmd.Parameters.AddWithValue("$next",expected+1);cmd.Parameters.AddWithValue("$payload",bytes);
        cmd.Parameters.AddWithValue("$expected",expected);
        if(cmd.ExecuteNonQuery()!=1)return false;
        if(!AppendChronicle(cmd,previous,copy.Snapshot,tick,expected+1))return false;
        tx.Commit();revision=expected+1;return true;
    }
}
