using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;
using Models.Autorization.Contracts.Responses;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Npgsql;

internal static class AuthMigrationCutoverSmoke
{
    internal static async Task Run(string source, string directory, string postgres, User active, User disabled,
        string password)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var ct = timeout.Token;
        using var protection = await AuthMigrationKeyRingFixture.CreateAsync(source, directory, active.PasswordHash, ct);
        var sourceHash = SHA256.HashData(await File.ReadAllBytesAsync(source, ct));
        var rollback = Path.Combine(directory, "rollback.sqlite");
        File.Copy(source, rollback);
        var transfer = await AuthMigrationRehearsal.CommitFixtureAsync(source, postgres, ct);
        if (!transfer.ValuesMatched || transfer.TransferReady || transfer.Mode != "disposable-commit-rehearsal")
            throw new InvalidOperationException("The disposable transfer was not verified.");

        // The two hosts use the same test key files. Session validity must still come from the selected database.
        using var key = RSA.Create(2048);
        var privateKey = Path.Combine(directory, "fixture-signing-private.pem");
        var publicKey = Path.Combine(directory, "fixture-signing-public.pem");
        var privateOptions = new FileStreamOptions { Access = FileAccess.Write, Mode = FileMode.CreateNew };
        if (!OperatingSystem.IsWindows())
            privateOptions.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        await using (var file = new FileStream(privateKey, privateOptions))
        await using (var writer = new StreamWriter(file))
            await writer.WriteAsync(key.ExportPkcs8PrivateKeyPem().AsMemory(), ct);
        await File.WriteAllTextAsync(publicKey, key.ExportSubjectPublicKeyInfoPem(), ct);
        var publicKeyHash = SHA256.HashData(await File.ReadAllBytesAsync(publicKey, ct));
        AuthResponse? postgresSession = null;
        var postgresConnection = new NpgsqlConnectionStringBuilder(postgres)
        {
            Pooling = false,
            IncludeErrorDetail = false
        }.ConnectionString;
        string? postgresChallenge = null;
        await WithAuth(postgresConnection, directory, privateKey, publicKey, protection.Settings(protection.WrongRing), async http =>
        {
            postgresChallenge = await protection.BeginLoginAsync(http, password, ct);
            await protection.CompleteLoginAsync(http, postgresChallenge, HttpStatusCode.Unauthorized, ct);
        }, ct);
        await WithAuth(postgresConnection, directory, privateKey, publicKey, protection.Settings(protection.PostgresRing), async http =>
        {
            await protection.CompleteLoginAsync(http, postgresChallenge ?? throw new InvalidOperationException("MFA challenge was not issued."),
                HttpStatusCode.OK, ct);
            postgresSession = await CheckAccounts(http, active, disabled, password, ct);
            await RequireSessionStatus(http, postgresSession.AccessToken, HttpStatusCode.NoContent, ct);
        }, ct);

        // Rollback selects a verified SQLite copy after the PostgreSQL host has stopped.
        if (!SHA256.HashData(await File.ReadAllBytesAsync(source, ct)).SequenceEqual(sourceHash) ||
            !SHA256.HashData(await File.ReadAllBytesAsync(rollback, ct)).SequenceEqual(sourceHash))
            throw new InvalidOperationException("Migration or PostgreSQL startup changed the SQLite fixture.");
        var sqliteConnection = new SqliteConnectionStringBuilder
        {
            DataSource = rollback, Mode = SqliteOpenMode.ReadWrite, Pooling = false
        }.ConnectionString;
        var priorSession = postgresSession ?? throw new InvalidOperationException("PostgreSQL session fixture was not created.");
        await WithAuth(sqliteConnection, directory, privateKey, publicKey, protection.Settings(protection.SqliteRing), async http =>
        {
            await RequireSessionStatus(http, priorSession.AccessToken, HttpStatusCode.Unauthorized, ct);
            using var refresh = await http.PostAsJsonAsync("/api/auth/refresh", new { priorSession.RefreshToken }, ct);
            if (refresh.StatusCode != HttpStatusCode.Unauthorized)
                throw new InvalidOperationException("PostgreSQL-only session was accepted after fallback.");
            var sqliteChallenge = await protection.BeginLoginAsync(http, password, ct);
            await protection.CompleteLoginAsync(http, sqliteChallenge, HttpStatusCode.OK, ct);
            var session = await CheckAccounts(http, active, disabled, password, ct);
            await RequireSessionStatus(http, session.AccessToken, HttpStatusCode.NoContent, ct);
        }, ct);
        if (!SHA256.HashData(await File.ReadAllBytesAsync(publicKey, ct)).SequenceEqual(publicKeyHash))
            throw new InvalidOperationException("Switchback changed the signing public key.");
        if (!SHA256.HashData(await File.ReadAllBytesAsync(source, ct)).SequenceEqual(sourceHash))
            throw new InvalidOperationException("SQLite fallback changed the original fixture.");
        Console.WriteLine("Auth cutover rehearsal passed: committed PostgreSQL fixture, real Auth HTTP login, SQLite fallback and session separation.");
    }

    private static async Task<AuthResponse> CheckAccounts(HttpClient http, User active, User disabled, string password,
        CancellationToken ct)
    {
        using var good = await http.PostAsJsonAsync("/api/auth/login", new { active.Login, Password = password }, ct);
        var session = good.IsSuccessStatusCode ? await good.Content.ReadFromJsonAsync<AuthResponse>(ct) : null;
        if (session?.User.Id != active.Id || string.IsNullOrEmpty(session.RefreshToken))
            throw new InvalidOperationException("Migrated active account could not sign in with its original identity.");
        using var rejected = await http.PostAsJsonAsync("/api/auth/login", new { disabled.Login, Password = password }, ct);
        if (rejected.StatusCode != HttpStatusCode.Unauthorized)
            throw new InvalidOperationException("Migrated disabled account was not rejected.");
        return session;
    }

    private static async Task RequireSessionStatus(HttpClient http, string token, HttpStatusCode expected, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/auth/sessions/validate");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await http.SendAsync(request, ct);
        if (response.StatusCode != expected)
            throw new InvalidOperationException("Strict account-session validation returned an unexpected status.");
    }

    private static async Task WithAuth(string connection, string directory, string privateKey, string publicKey,
        IReadOnlyDictionary<string, string> fixtureSettings, Func<HttpClient, Task> check,
        CancellationToken ct)
    {
        var host = Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ??
            (Path.GetFileNameWithoutExtension(Environment.ProcessPath) == "dotnet" ? Environment.ProcessPath! : "dotnet");
        var smoke = typeof(AuthMigrationCutoverSmoke).Assembly.Location;
        var start = new ProcessStartInfo(host)
        {
            WorkingDirectory = directory,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        start.Environment.Clear();
        foreach (var name in new[] { "PATH", "SystemRoot", "DOTNET_ROOT" })
            if (Environment.GetEnvironmentVariable(name) is { } value)
                start.Environment[name] = value;
        start.Environment["HOME"] = directory;
        start.Environment["Authorization__ConnectionString"] = connection;
        start.Environment["Authorization__Jwt__PrivateKeyPath"] = privateKey;
        start.Environment["Authorization__Jwt__PublicKeyPath"] = publicKey;
        start.Environment["Authorization__Jwt__EnableKeyRing"] = "true";
        start.Environment["ASPNETCORE_ENVIRONMENT"] = "Development";
        start.Environment["Urls__Http"] = "http://127.0.0.1:0";
        foreach (var (name, value) in fixtureSettings)
            start.Environment[name.Replace(":", "__")] = value;
        foreach (var argument in new[] { "exec", "--runtimeconfig", Path.ChangeExtension(smoke, ".runtimeconfig.json"),
                     "--depsfile", Path.ChangeExtension(smoke, ".deps.json"), typeof(Api.Auth.Program).Assembly.Location })
            start.ArgumentList.Add(argument);

        using var process = new Process { StartInfo = start, EnableRaisingEvents = true };
        var address = new TaskCompletionSource<Uri>(TaskCreationOptions.RunContinuationsAsynchronously);
        process.Exited += (_, _) => address.TrySetException(new InvalidOperationException("Auth exited before HTTP readiness."));
        process.OutputDataReceived += (_, e) =>
        {
            const string prefix = "Now listening on: ";
            var line = e.Data?.Trim();
            if (line?.StartsWith(prefix, StringComparison.Ordinal) == true &&
                Uri.TryCreate(line[prefix.Length..], UriKind.Absolute, out var uri) &&
                uri.Scheme == "http" && uri.Host == "127.0.0.1")
                address.TrySetResult(uri);
        };
        // Drain output without copying credential-bearing or provider logs into CI.
        process.ErrorDataReceived += (_, _) => { };
        if (!process.Start()) throw new InvalidOperationException("Could not start Auth.");
        try
        {
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            using var http = new HttpClient { BaseAddress = await address.Task.WaitAsync(ct) };
            using var health = await http.GetAsync("/health", ct);
            health.EnsureSuccessStatusCode();
            await check(http);
        }
        finally
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync(CancellationToken.None);
        }
    }
}
