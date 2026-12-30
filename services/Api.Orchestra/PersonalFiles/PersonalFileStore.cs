using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace MysticEgo.Api.Orchestra.PersonalFiles;

/// <summary>Identifiers obtained from a verified personal session, never from an upload body.</summary>
internal readonly record struct AuditDevice(Guid Owner, Guid Device);
internal sealed record UploadState(Guid Revision, int Received, int Length, string State, long Generation);
internal sealed record FileRevision(Guid Revision, int Length, long BaseGeneration, bool Current);
internal sealed record FileChange(long Cursor, Guid File, long Generation, Guid? Current, bool Deleted);
internal sealed record FileHistory(long Generation, long ExpiresAt, IReadOnlyList<FileRevision> Versions);

/// <summary>
/// One installation's private object store. Input is opaque client ciphertext, including
/// the name and metadata. No file paths, plaintext index, club replicas or MCP routes.
/// The caller owns authentication and must supply a live, authoritative Audit grant check.
/// </summary>
internal sealed class PersonalFileStore
{
    internal const int MaxChunk = 256 * 1024;
    internal const int MaxFile = 8 * 1024 * 1024;
    private readonly string connection;
    private readonly long quota;
    private readonly TimeProvider clock;
    private readonly Func<AuditDevice, bool> active;

    internal PersonalFileStore(string privateDatabase, long ownerQuota, TimeProvider clock,
        Func<AuditDevice, bool> activeAuditDevice)
    {
        if (!Path.IsPathFullyQualified(privateDatabase) || ownerQuota < 1)
            throw new ArgumentException("Expected private absolute database path and positive quota");
        connection = new SqliteConnectionStringBuilder
        {
            DataSource = privateDatabase, ForeignKeys = true, Pooling = false, DefaultTimeout = 5
        }.ToString();
        this.clock = clock;
        quota = ownerQuota;
        active = activeAuditDevice ?? throw new ArgumentNullException(nameof(activeAuditDevice));
        using var db = Open();
        using var create = db.CreateCommand();
        create.CommandText = """
            CREATE TABLE IF NOT EXISTS revoked(
                owner TEXT NOT NULL, device TEXT NOT NULL, PRIMARY KEY(owner,device));
            CREATE TABLE IF NOT EXISTS files(
                owner TEXT NOT NULL, file TEXT NOT NULL, generation INTEGER NOT NULL,
                head TEXT, expires INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, stamp INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY(owner,file));
            CREATE INDEX IF NOT EXISTS change_cursor ON files(owner,stamp);
            CREATE TRIGGER IF NOT EXISTS next_cursor AFTER UPDATE OF generation ON files BEGIN
                UPDATE files SET stamp=1+(SELECT MAX(stamp) FROM files WHERE owner=NEW.owner)
                WHERE owner=NEW.owner AND file=NEW.file;
            END;
            CREATE TABLE IF NOT EXISTS revisions(
                owner TEXT NOT NULL, rev TEXT NOT NULL, file TEXT NOT NULL, device TEXT NOT NULL,
                base INTEGER NOT NULL, length INTEGER NOT NULL, digest BLOB NOT NULL, days INTEGER NOT NULL,
                received INTEGER NOT NULL DEFAULT 0, deadline INTEGER NOT NULL,
                state TEXT NOT NULL DEFAULT 'uploading', result INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY(owner,rev),
                FOREIGN KEY(owner,file) REFERENCES files(owner,file) ON DELETE CASCADE);
            CREATE INDEX IF NOT EXISTS versions ON revisions(owner,file,state);
            CREATE TABLE IF NOT EXISTS parts(
                owner TEXT NOT NULL, rev TEXT NOT NULL, pos INTEGER NOT NULL, data BLOB NOT NULL,
                PRIMARY KEY(owner,rev,pos),
                FOREIGN KEY(owner,rev) REFERENCES revisions(owner,rev) ON DELETE CASCADE);
            """;
        create.ExecuteNonQuery();
    }

    private SqliteConnection Open()
    {
        var db = new SqliteConnection(connection);
        try
        {
            db.Open();
            using var command = db.CreateCommand();
            command.CommandText = "PRAGMA secure_delete=ON";
            command.ExecuteNonQuery();
            return db;
        }
        catch { db.Dispose(); throw; }
    }

    private sealed class Session(SqliteConnection db, SqliteTransaction tx, AuditDevice user)
    {
        internal SqliteCommand Sql(string text, params object[] values)
        {
            var cmd = db.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = text;
            cmd.Parameters.AddWithValue("$owner", user.Owner.ToString("N"));
            cmd.Parameters.AddWithValue("$device", user.Device.ToString("N"));
            for (var i = 0; i < values.Length; i++)
                cmd.Parameters.AddWithValue("$p" + i, values[i] is Guid id ? id.ToString("N") : values[i]);
            return cmd;
        }

        internal int Change(string sql, params object[] values)
        {
            using var cmd = Sql(sql, values);
            return cmd.ExecuteNonQuery();
        }

        internal long Number(string sql, params object[] values)
        {
            using var cmd = Sql(sql, values);
            return cmd.ExecuteScalar() is long v ? v : throw new KeyNotFoundException();
        }

        internal UploadState Status(Guid revision)
        {
            using var cmd = Sql("""
                SELECT received,length,state,result FROM revisions
                WHERE owner=$owner AND rev=$p0 AND device=$device
                """, revision);
            using var row = cmd.ExecuteReader();
            if (!row.Read()) throw new KeyNotFoundException();
            return new(revision, row.GetInt32(0), row.GetInt32(1), row.GetString(2), row.GetInt64(3));
        }

        internal void Cleanup(long now)
        {
            Change("DELETE FROM revisions WHERE owner=$owner AND state='uploading' AND deadline<=$p0", now);
            Change("""
                UPDATE files SET deleted=1,head=NULL,generation=generation+1
                WHERE owner=$owner AND deleted=0 AND expires<=$p0
                """, now);
            Change("""
                DELETE FROM revisions WHERE owner=$owner AND file IN
                (SELECT file FROM files WHERE owner=$owner AND deleted=1)
                """);
            Change("""
                DELETE FROM files WHERE owner=$owner AND deleted=0 AND generation=0
                AND NOT EXISTS (SELECT 1 FROM revisions r WHERE r.owner=files.owner AND r.file=files.file)
                """);
        }

        internal byte[] Verified(Guid revision, int size, byte[] digest)
        {
            var bytes = new byte[size];
            var total = 0;
            using var cmd = Sql("SELECT pos,data FROM parts WHERE owner=$owner AND rev=$p0 ORDER BY pos", revision);
            using var rows = cmd.ExecuteReader();
            while (rows.Read())
            {
                var chunk = (byte[])rows[1];
                if (rows.GetInt32(0) != total || chunk.Length > size - total)
                    throw new InvalidDataException("Invalid segment offsets");
                chunk.CopyTo(bytes, total);
                total += chunk.Length;
            }
            if (total != size || !CryptographicOperations.FixedTimeEquals(SHA256.HashData(bytes), digest))
                throw new InvalidDataException("Incomplete or corrupt ciphertext");
            return bytes;
        }
    }

    private T WithDevice<T>(AuditDevice user, Func<Session, long, T> operation)
    {
        if (user.Owner == Guid.Empty || user.Device == Guid.Empty || !active(user))
            throw new UnauthorizedAccessException();
        using var db = Open();
        using var tx = db.BeginTransaction(deferred: false);
        var s = new Session(db, tx, user);
        if (s.Number("SELECT COUNT(*) FROM revoked WHERE owner=$owner AND device=$device") != 0)
            throw new UnauthorizedAccessException();
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        s.Cleanup(now);
        // Keep expiry durable even if the following operation finds a deleted object.
        tx.Save("request");
        T result;
        try
        {
            result = operation(s, now);
            if (!active(user)) throw new UnauthorizedAccessException();
        }
        catch
        {
            tx.Rollback("request");
            tx.Commit();
            throw;
        }
        tx.Commit();
        return result;
    }

    /// <summary>Reserve the full object size. Retrying the identical request returns the next byte offset.</summary>
    internal UploadState Begin(AuditDevice user, Guid file, Guid revision, long generation,
        int length, byte[] sha256, int keepDays) => WithDevice(user, (s, now) =>
    {
        if (file == Guid.Empty || revision == Guid.Empty || generation < 0 ||
            length is < 1 or > MaxFile || sha256 is not { Length: 32 } || keepDays is < 1 or > 90)
            throw new ArgumentException("Invalid revision");
        if (s.Number("SELECT COUNT(*) FROM revisions WHERE owner=$owner AND rev=$p0", revision) != 0)
        {
            if (s.Number("""
                SELECT COUNT(*) FROM revisions WHERE owner=$owner AND rev=$p0 AND device=$device
                AND file=$p1 AND base=$p2 AND length=$p3 AND digest=$p4 AND days=$p5
                """, revision, file, generation, length, sha256, keepDays) == 0)
                throw new InvalidOperationException("Revision identifier already used");
            return s.Status(revision);
        }

        var used = s.Number("SELECT COALESCE(SUM(length),0) FROM revisions WHERE owner=$owner");
        if (used > quota - length || s.Number("SELECT COUNT(*) FROM revisions WHERE owner=$owner") >= 2048)
            throw new InvalidOperationException("Owner quota exceeded");
        if (generation == 0)
            s.Change("""
                INSERT OR IGNORE INTO files(owner,file,generation,expires) VALUES($owner,$p0,0,$p1)
                """, file, now + keepDays * 86400L);
        var current = s.Number("SELECT generation FROM files WHERE owner=$owner AND file=$p0 AND deleted=0", file);
        if (generation > current) throw new InvalidOperationException("Unknown generation");
        s.Change("""
            INSERT INTO revisions(owner,rev,file,device,base,length,digest,deadline,days)
            VALUES($owner,$p0,$p1,$device,$p2,$p3,$p4,$p5,$p6)
            """, revision, file, generation, length, sha256, now + 86400, keepDays);
        return s.Status(revision);
    });

    internal UploadState Resume(AuditDevice user, Guid revision) => WithDevice(user, (s, _) => s.Status(revision));

    /// <summary>Only the initiating device can append. An exact repeated segment is idempotent.</summary>
    internal UploadState Append(AuditDevice user, Guid revision, int offset, byte[] chunk) =>
        WithDevice(user, (s, _) =>
        {
            if (chunk is not { Length: > 0 and <= MaxChunk } || offset < 0)
                throw new ArgumentException("Invalid segment");
            var status = s.Status(revision);
            if (status.State != "uploading") throw new InvalidOperationException("Already committed");
            if (offset < status.Received && s.Number("""
                SELECT COUNT(*) FROM parts WHERE owner=$owner AND rev=$p0 AND pos=$p1 AND data=$p2
                """, revision, offset, chunk) == 1) return status;
            if (offset != status.Received || chunk.Length > status.Length - offset ||
                s.Number("SELECT COUNT(*) FROM parts WHERE owner=$owner AND rev=$p0", revision) >= 512)
                throw new InvalidOperationException("Unexpected offset or segment limit");
            s.Change("INSERT INTO parts VALUES($owner,$p0,$p1,$p2)", revision, offset, chunk);
            s.Change("UPDATE revisions SET received=received+$p1 WHERE owner=$owner AND rev=$p0", revision, chunk.Length);
            return s.Status(revision);
        });

    /// <summary>A late offline version remains readable without replacing the selected revision.</summary>
    internal UploadState Commit(AuditDevice user, Guid revision) => WithDevice(user, (s, _) =>
    {
        var status = s.Status(revision);
        if (status.State != "uploading") return status;
        using var cmd = s.Sql("SELECT file,base,digest FROM revisions WHERE owner=$owner AND rev=$p0", revision);
        using var row = cmd.ExecuteReader();
        if (!row.Read()) throw new KeyNotFoundException();
        var file = row.GetString(0);
        var generation = row.GetInt64(1);
        var digest = (byte[])row[2];
        row.Close();
        s.Verified(revision, status.Length, digest);
        var advanced = s.Change("""
            UPDATE files SET head=$p0,generation=generation+1
            WHERE owner=$owner AND file=$p1 AND deleted=0 AND generation=$p2
            """, revision, file, generation);
        // A sibling changes what a user would delete or resolve. Invalidate stale
        // decisions even though the current content did not change.
        if (advanced == 0)
            s.Change("UPDATE files SET generation=generation+1 WHERE owner=$owner AND file=$p0 AND deleted=0", file);
        var result = s.Number("SELECT generation FROM files WHERE owner=$owner AND file=$p0 AND deleted=0", file);
        s.Change("""
            UPDATE revisions SET state=$p1,result=$p2 WHERE owner=$owner AND rev=$p0
            """, revision, advanced == 1 ? "accepted" : "conflict", result);
        return s.Status(revision);
    });

    internal void Cancel(AuditDevice user, Guid revision) => WithDevice(user, (s, _) =>
        s.Change("DELETE FROM revisions WHERE owner=$owner AND device=$device AND rev=$p0 AND state='uploading'", revision));

    /// <summary>
    /// A bounded page of changed objects, including tombstones. Each owner has an
    /// independent cursor. A device advances it only after committing its local copy.
    /// </summary>
    internal IReadOnlyList<FileChange> Changes(AuditDevice user, long after, int pageSize = 100) =>
        WithDevice(user, (s, _) =>
        {
            if (after < 0 || pageSize is < 1 or > 100) throw new ArgumentOutOfRangeException();
            using var cmd = s.Sql("""
                SELECT stamp,file,generation,head,deleted FROM files
                WHERE owner=$owner AND stamp>$p0 ORDER BY stamp LIMIT $p1
                """, after, pageSize);
            using var rows = cmd.ExecuteReader();
            var items = new List<FileChange>();
            while (rows.Read())
                items.Add(new(rows.GetInt64(0), Guid.Parse(rows.GetString(1)), rows.GetInt64(2),
                    rows.IsDBNull(3) ? null : Guid.Parse(rows.GetString(3)), rows.GetBoolean(4)));
            return items;
        });

    internal FileHistory History(AuditDevice user, Guid file) => WithDevice(user, (s, _) =>
    {
        using var cmd = s.Sql("""
            SELECT f.generation,f.expires,r.rev,r.length,r.base,f.head=r.rev FROM files f
            JOIN revisions r ON r.owner=f.owner AND r.file=f.file
            WHERE f.owner=$owner AND f.file=$p0 AND f.deleted=0 AND r.state!='uploading' ORDER BY r.rowid
            """, file);
        using var rows = cmd.ExecuteReader();
        var revisions = new List<FileRevision>();
        long generation = 0, expires = 0;
        while (rows.Read())
        {
            generation = rows.GetInt64(0);
            expires = rows.GetInt64(1);
            revisions.Add(new(Guid.Parse(rows.GetString(2)), rows.GetInt32(3), rows.GetInt64(4), rows.GetBoolean(5)));
        }
        if (revisions.Count == 0) throw new KeyNotFoundException();
        return new FileHistory(generation, expires, revisions);
    });

    internal byte[] Read(AuditDevice user, Guid file, Guid revision) => WithDevice(user, (s, _) =>
    {
        using var cmd = s.Sql("""
            SELECT length,digest FROM revisions WHERE owner=$owner AND file=$p0 AND rev=$p1 AND state!='uploading'
            """, file, revision);
        using var row = cmd.ExecuteReader();
        if (!row.Read()) throw new KeyNotFoundException();
        var length = row.GetInt32(0);
        var digest = (byte[])row[1];
        row.Close();
        return s.Verified(revision, length, digest);
    });

    /// <summary>Resolve a collision or restore an older version without rewinding the generation counter.</summary>
    internal long Select(AuditDevice user, Guid file, long expected, Guid revision) => WithDevice(user, (s, _) =>
    {
        if (s.Change("""
            UPDATE files SET head=$p0,generation=generation+1 WHERE owner=$owner AND file=$p1
            AND deleted=0 AND generation=$p2 AND EXISTS(
              SELECT 1 FROM revisions WHERE owner=$owner AND file=$p1 AND rev=$p0 AND state!='uploading')
            """, revision, file, expected) != 1)
            throw new InvalidOperationException("Stale selection or unavailable revision");
        return expected + 1;
    });

    internal void Delete(AuditDevice user, Guid file, long expected) => WithDevice(user, (s, _) =>
    {
        if (s.Change("""
            UPDATE files SET head=NULL,generation=generation+1,deleted=1
            WHERE owner=$owner AND file=$p0 AND generation=$p1 AND deleted=0
            """, file, expected) != 1)
            throw new InvalidOperationException("Stale removal");
        return s.Change("DELETE FROM revisions WHERE owner=$owner AND file=$p0", file);
    });

    /// <summary>Prevent further access even if the previous device token is still cached by a client.</summary>
    internal void Revoke(AuditDevice user, Guid lostDevice) => WithDevice(user, (s, _) =>
    {
        if (lostDevice == Guid.Empty || lostDevice == user.Device) throw new ArgumentException("Invalid device");
        s.Change("INSERT OR IGNORE INTO revoked VALUES($owner,$p0)", lostDevice);
        return s.Change("DELETE FROM revisions WHERE owner=$owner AND device=$p0 AND state='uploading'", lostDevice);
    });
}
