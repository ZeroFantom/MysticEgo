using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Contracts.Responses;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

internal sealed class AuthMigrationKeyRingFixture(string directory, User user, byte[] seed) : IDisposable
{
    private readonly byte[] keySeed = seed;
    private const string Realm = "auth-migration-fixture";
    private string CertificatePath => Path.Combine(directory, "fixture-protection.pfx");
    private string PasswordPath => Path.Combine(directory, "fixture-protection.password");
    internal string PostgresRing => Path.Combine(directory, "ring-postgres");
    internal string SqliteRing => Path.Combine(directory, "ring-sqlite");
    internal string WrongRing => Path.Combine(directory, "ring-unrelated");

    internal IReadOnlyDictionary<string, string> Settings(string ring) => new Dictionary<string, string>
    {
        ["Authorization:DataProtection:Enabled"] = "true",
        ["Authorization:DataProtection:KeyRingPath"] = ring,
        ["Authorization:DataProtection:CertificatePath"] = CertificatePath,
        ["Authorization:DataProtection:CertificatePasswordPath"] = PasswordPath,
        ["Authorization:MfaPilot:Enabled"] = "true",
        ["Authorization:MfaPilot:Realm"] = Realm,
        ["Authorization:MfaPilot:Accounts:0"] = user.Id.ToString()
    };

    internal static async Task<AuthMigrationKeyRingFixture> CreateAsync(string source, string directory,
        string passwordHash, CancellationToken ct)
    {
        var user = new User
        {
            Login = "fixture-mfa", PasswordHash = passwordHash,
            CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
        };
        var fixture = new AuthMigrationKeyRingFixture(directory, user, RandomNumberGenerator.GetBytes(Totp.SeedBytes));
        var origin = Path.Combine(directory, "ring-origin");
        try
        {
            foreach (var ring in new[] { origin, fixture.PostgresRing, fixture.SqliteRing, fixture.WrongRing })
            {
                if (OperatingSystem.IsWindows()) Directory.CreateDirectory(ring);
                else Directory.CreateDirectory(ring, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            }

            var password = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
            using var rsa = RSA.Create(2048);
            var request = new CertificateRequest("CN=Auth migration fixture", rsa, HashAlgorithmName.SHA256,
                RSASignaturePadding.Pkcs1);
            using var certificate = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(7));
            WritePrivate(fixture.CertificatePath, certificate.Export(X509ContentType.Pfx, password));
            WritePrivate(fixture.PasswordPath, System.Text.Encoding.UTF8.GetBytes(password));

            var services = new ServiceCollection();
            AuthKeyRing.Configure(services, new ConfigurationBuilder().AddInMemoryCollection(fixture.Settings(origin)
                .Select(setting => KeyValuePair.Create<string, string?>(setting.Key, setting.Value))).Build());
            using (var provider = services.BuildServiceProvider())
            {
                var options = new DbContextOptionsBuilder<AuthDbContext>()
                    .UseSqlite(new SqliteConnectionStringBuilder { DataSource = source, Pooling = false }.ConnectionString).Options;
                await using var db = new AuthDbContext(options);
                db.Users.Add(user);
                await db.SaveChangesAsync(ct);
                var factor = new AccountTotpFactor { UserId = user.Id, FactorId = Guid.NewGuid(), Enabled = true };
                factor.ProtectedSeed = new TotpFactorLedger(db, provider.GetRequiredService<IDataProtectionProvider>(), Realm)
                    .ProtectSeed(user.Id, factor.FactorId, fixture.keySeed);
                db.Set<AccountTotpFactor>().Add(factor);
                await db.SaveChangesAsync(ct);
            }

            var keys = Directory.GetFiles(origin, "key-*.xml");
            if (keys.Length == 0) throw new InvalidOperationException("The encrypted key ring fixture was not persisted.");
            foreach (var key in keys)
                foreach (var ring in new[] { fixture.PostgresRing, fixture.SqliteRing })
                    File.Copy(key, Path.Combine(ring, Path.GetFileName(key)));
            return fixture;
        }
        catch
        {
            fixture.Dispose();
            throw;
        }
    }

    private static void WritePrivate(string path, byte[] bytes)
    {
        try
        {
            var options = new FileStreamOptions { Access = FileAccess.Write, Mode = FileMode.CreateNew };
            if (!OperatingSystem.IsWindows()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            using var file = new FileStream(path, options);
            file.Write(bytes);
        }
        finally { CryptographicOperations.ZeroMemory(bytes); }
    }

    internal async Task<string> BeginLoginAsync(HttpClient http, string password, CancellationToken ct)
    {
        using var begin = await http.PostAsJsonAsync("/api/auth/mfa/login/begin", new { user.Login, Password = password }, ct);
        begin.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await begin.Content.ReadAsStringAsync(ct));
        return document.RootElement.GetProperty("challenge").GetString()
            ?? throw new InvalidOperationException("Auth returned an empty MFA challenge.");
    }

    internal async Task CompleteLoginAsync(HttpClient http, string challenge, HttpStatusCode expected, CancellationToken ct)
    {
        var code = Totp.Compute(keySeed, DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 30).ToString("D6", CultureInfo.InvariantCulture);
        using var complete = await http.PostAsJsonAsync("/api/auth/mfa/login/complete", new { challenge, code }, ct);
        if (complete.StatusCode != expected)
            throw new InvalidOperationException("MFA with the copied key ring returned an unexpected status.");
        if (expected == HttpStatusCode.OK)
        {
            var session = await complete.Content.ReadFromJsonAsync<AuthResponse>(ct);
            if (session?.User.Id != user.Id || string.IsNullOrEmpty(session.AccessToken))
                throw new InvalidOperationException("MFA did not preserve the migrated account identity.");
        }
    }

    public void Dispose() => CryptographicOperations.ZeroMemory(keySeed);
}
