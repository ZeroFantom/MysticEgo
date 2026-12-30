using System.Security.Cryptography;
using Microsoft.Data.Sqlite;
using MysticEgo.Api.Orchestra.PersonalFiles;

var folder = Directory.CreateTempSubdirectory("personal-files-");
try
{
    var location = Path.Combine(folder.FullName, "private.sqlite");
    var clock = new TestClock();
    var pc = new AuditDevice(Guid.NewGuid(), Guid.NewGuid());
    var phone = new AuditDevice(pc.Owner, Guid.NewGuid());
    var stranger = new AuditDevice(Guid.NewGuid(), Guid.NewGuid());
    var agent = new AuditDevice(pc.Owner, Guid.NewGuid());
    var permitted = new HashSet<AuditDevice> { pc, phone, stranger };
    PersonalFileStore Open() => new(location, 1024, clock, permitted.Contains);
    var first = Open();
    var file = Guid.NewGuid();
    var root = Guid.NewGuid();
    var data = RandomNumberGenerator.GetBytes(177);
    var hash = SHA256.HashData(data);
    var count = 0;
    void Check(bool success, string title)
    {
        if (!success) throw new Exception(title);
        Console.WriteLine($"PASS {++count} {title}");
    }
    void Reject<T>(Action call, string title) where T : Exception
    {
        try { call(); }
        catch (T) { Check(true, title); return; }
        throw new Exception("Expected rejection: " + title);
    }
    Guid Stage(PersonalFileStore store, AuditDevice user, Guid id, long generation, byte[] payload)
    {
        var revision = Guid.NewGuid();
        store.Begin(user, id, revision, generation, payload.Length, SHA256.HashData(payload), 2);
        store.Append(user, revision, 0, payload);
        return revision;
    }

    Reject<UnauthorizedAccessException>(() => first.Begin(agent, file, root, 0, data.Length, hash, 2),
        "club device has no personal grant");
    first.Begin(pc, file, root, 0, data.Length, hash, 2);
    first.Append(pc, root, 0, data[..53]);
    var second = Open();
    Check(second.Resume(pc, root).Received == 53, "resume across reopened connections");
    Check(second.Begin(pc, file, root, 0, data.Length, hash, 2).Received == 53, "same request idempotent");
    Reject<InvalidOperationException>(() => second.Begin(pc, file, root, 0, 40, hash, 2),
        "same revision cannot change its length");
    Check(second.Changes(phone, 0).Count == 0, "partial upload is not listed");
    Reject<InvalidOperationException>(() => second.Begin(pc, file, root, 0, data.Length, hash, 3),
        "retry cannot extend retention");
    Reject<KeyNotFoundException>(() => second.Resume(phone, root), "partial upload bound to initiating device");
    Reject<KeyNotFoundException>(() => second.Read(phone, file, root), "partial data never visible");
    Reject<InvalidDataException>(() => second.Commit(pc, root), "short write not committed");
    Check(first.Append(pc, root, 0, data[..53]).Received == 53, "identical retry");
    Reject<InvalidOperationException>(() => first.Append(pc, root, 0, data[..52]), "overlap");
    Reject<InvalidOperationException>(() => first.Append(pc, root, 54, data[54..]), "gap");
    Reject<InvalidOperationException>(() => second.Begin(phone, Guid.NewGuid(), Guid.NewGuid(), 0, 900, hash, 2),
        "incomplete upload reserves full owner quota");
    first.Append(pc, root, 53, data[53..]);
    Check(first.Commit(pc, root) == second.Commit(pc, root), "retry after lost commit response");
    Check(second.Read(phone, file, root).SequenceEqual(data), "same owner's phone can read ciphertext");
    var cursor = second.Changes(phone, 0).Single();
    Check(cursor.Current == root && cursor.File == file && second.Changes(phone, cursor.Cursor).Count == 0,
        "offline device discovers committed object once");
    Check(first.Changes(stranger, 0).Count == 0, "no cross-owner listing");
    Reject<KeyNotFoundException>(() => first.Read(stranger, file, root), "foreign account isolation");
    var external = Stage(second, stranger, file, 0, data[..2]);
    second.Commit(stranger, external);
    Check(second.History(stranger, file).Versions.Count == 1, "same file ID in two owners");

    var bad = Guid.NewGuid();
    first.Begin(phone, file, bad, 1, 5, hash, 2);
    first.Append(phone, bad, 0, data[..5]);
    Reject<InvalidDataException>(() => first.Commit(phone, bad), "invalid digest");
    second.Cancel(phone, bad);
    Reject<KeyNotFoundException>(() => first.Resume(phone, bad), "cancel releases partial upload");

    var a = Stage(first, pc, file, 1, data[..80]);
    var b = Stage(second, phone, file, 1, data[..60]);
    using var start = new Barrier(2);
    var results = await Task.WhenAll(
        Task.Run(() => { start.SignalAndWait(); return first.Commit(pc, a); }),
        Task.Run(() => { start.SignalAndWait(); return second.Commit(phone, b); }));
    Check(results.Count(x => x.State == "accepted") == 1 && results.Count(x => x.State == "conflict") == 1,
        "concurrent writers preserve sibling");
    var history = second.History(phone, file);
    Check(history.Generation == 3 && history.Versions.Count == 3 && history.Versions.Count(x => x.Current) == 1,
        "exactly one head");
    Check(first.Read(pc, file, a).SequenceEqual(data[..80]) && second.Read(phone, file, b).SequenceEqual(data[..60]),
        "both divergent versions downloadable");
    var updated = first.Changes(pc, cursor.Cursor).Single();
    Check(updated.Generation == 3 && updated.Cursor > cursor.Cursor, "sibling invalidates local history");
    Reject<InvalidOperationException>(() => first.Delete(pc, file, 2), "unseen conflict protects both versions");
    var other = results.Single(x => x.State == "conflict").Revision;
    Check(first.Select(pc, file, 3, other) == 4, "explicit conflict resolution");
    Reject<InvalidOperationException>(() => second.Select(phone, file, 2, root), "stale resolution");
    Check(second.Select(phone, file, 4, root) == 5 && first.History(pc, file).Versions.Single(x => x.Current).Revision == root,
        "restore first version without rewinding generation");

    var pending = Stage(second, phone, file, 5, data[..45]);
    first.Revoke(pc, phone.Device);
    Reject<UnauthorizedAccessException>(() => Open().Commit(phone, pending), "revoked device cannot finish after restart");
    Reject<UnauthorizedAccessException>(() => second.Read(phone, file, root), "revocation blocks stale client");
    Reject<UnauthorizedAccessException>(() => Stage(first, phone, file, 5, data[..3]), "revocation blocks new upload");
    var checks = 0;
    var revokedMidFlight = new PersonalFileStore(location, 1024, clock, _ => ++checks == 1);
    Reject<UnauthorizedAccessException>(() => revokedMidFlight.Delete(pc, file, 5), "authorization rechecked before commit");
    Check(first.History(pc, file).Generation == 5, "failed deletion rolled back");

    var offline = Stage(first, pc, file, 5, data[..25]);
    Reject<InvalidOperationException>(() => first.Delete(pc, file, 2), "stale deletion refused");
    first.Delete(pc, file, 5);
    var removed = first.Changes(pc, updated.Cursor).Single();
    Check(removed.Deleted && removed.Current is null && removed.Generation == 6, "offline deletion delivered");
    Reject<KeyNotFoundException>(() => first.Commit(pc, offline), "delete removes pending revision");
    Reject<KeyNotFoundException>(() => first.Read(pc, file, root), "delete removes prior revision");
    Reject<KeyNotFoundException>(() => Stage(second, pc, file, 0, data), "offline retry cannot resurrect tombstone");
    Check(first.Read(stranger, file, external).SequenceEqual(data[..2]), "foreign object unaffected");

    var next = Guid.NewGuid();
    var initial = Stage(first, pc, next, 0, data[..36]);
    first.Commit(pc, initial);
    var damaged = Stage(first, pc, next, 1, data[..52]);
    first.Commit(pc, damaged);
    using (var fault = new SqliteConnection("Data Source=" + location + ";Pooling=False"))
    {
        fault.Open();
        using var modify = fault.CreateCommand();
        modify.CommandText = "UPDATE parts SET data=zeroblob(52) WHERE rev=$revision";
        modify.Parameters.AddWithValue("$revision", damaged.ToString("N"));
        modify.ExecuteNonQuery();
    }
    Reject<InvalidDataException>(() => second.Read(pc, next, damaged), "at-rest damage detected");
    second.Select(pc, next, 2, initial);
    Check(first.Read(pc, next, initial).SequenceEqual(data[..36]), "revert after damaged revision");
    var page1 = first.Changes(pc, 0, 1).Single();
    var page2 = second.Changes(pc, page1.Cursor, 1).Single();
    Check(page1.Deleted && page2.File == next && page2.Cursor > page1.Cursor, "bounded cursor with deleted item");
    first.Delete(pc, next, 3);
    var reserved = Stage(first, pc, Guid.NewGuid(), 0, data);
    clock.Advance(1);
    Reject<KeyNotFoundException>(() => second.Resume(pc, reserved), "incomplete transfer expires");
    clock.Advance(1);
    Reject<KeyNotFoundException>(() => second.Read(stranger, file, external), "expiry removes committed data");
    Check(first.Changes(stranger, 0).Single().Deleted, "expiry delivers a tombstone");
    using var db = new SqliteConnection("Data Source=" + location + ";Pooling=False");
    db.Open();
    using var countParts = db.CreateCommand();
    countParts.CommandText = "SELECT COUNT(*) FROM parts";
    Check((long)countParts.ExecuteScalar()! == 0, "no retained payloads after deletion and expiry");
    Console.WriteLine($"Personal file checks passed: {count}");
}
finally
{
    folder.Delete(recursive: true);
}

sealed class TestClock : TimeProvider
{
    private DateTimeOffset now = DateTimeOffset.UnixEpoch;
    public override DateTimeOffset GetUtcNow() => now;
    public void Advance(int days) => now = now.AddDays(days);
}
