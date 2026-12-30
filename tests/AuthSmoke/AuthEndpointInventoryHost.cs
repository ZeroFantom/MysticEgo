using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Routing;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration.EnvironmentVariables;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

[assembly: HostingStartup(typeof(AuthEndpointInventoryHost))]

/// <summary>Запускает настоящий Api.Auth с одноразовой БД и сервером без сетевого сокета.
/// Доступен только в отдельном процессе AuthSmoke с режимом --endpoint-inventory.</summary>
internal sealed class AuthEndpointInventoryHost : IHostingStartup
{
    private sealed class Captured(int count, bool extended) : Exception
    {
        public int Count { get; } = count;
        public bool Extended { get; } = extended;
    }

    /// <summary>Прерывает запуск после построения конвейера и до открытия сокета.</summary>
    private sealed class CaptureFilter(EndpointDataSource source, IWebHostEnvironment env) : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => builder =>
        {
            next(builder);
            var inventory = AuthEndpointInventory.Verify(source.Endpoints.ToArray(), env.IsDevelopment());
            AuthMcpInventory.VerifyAsync(builder.ApplicationServices, builder.Build(), inventory).GetAwaiter().GetResult();
            throw new Captured(inventory.Count, env.IsDevelopment());
        };
    }

    /// <inheritdoc />
    public void Configure(IWebHostBuilder builder)
    {
        // ASP.NET Core также обнаруживает HostingStartup в сборке точки входа
        // у остальных тестовых хостов AuthSmoke. Их конфигурацию оставляем без изменений.
        if (Environment.GetCommandLineArgs() is not [_, "--endpoint-inventory"]) return;
        builder.ConfigureAppConfiguration((_, config) =>
        {
            // Реальный стенд и переменные Authorization__* не должны попасть в тест.
            foreach (var source in config.Sources.OfType<EnvironmentVariablesConfigurationSource>().ToArray())
                config.Sources.Remove(source);
        }).ConfigureServices(services => services.AddSingleton<IStartupFilter, CaptureFilter>());
    }

    internal static async Task<int> CaptureAsync(bool pilots)
    {
        var root = Directory.CreateTempSubdirectory("auth-inventory-");
        try
        {
            var options = new List<string>
            {
                "--applicationName=" + typeof(Api.Auth.Program).Assembly.GetName().Name,
                "--environment=" + (pilots ? "Development" : "Production"),
                "--preventHostingStartup=false",
                "--hostingStartupExcludeAssemblies=",
                "--hostingStartupAssemblies=" + typeof(AuthEndpointInventoryHost).Assembly.GetName().Name,
                "--contentRoot=" + root.FullName,
                "--Urls:Http=http://127.0.0.1:0",
                "--Logging:LogLevel:Default=None",
                "--Authorization:ConnectionString=" + new SqliteConnectionStringBuilder
                    { DataSource = Path.Combine(root.FullName, "auth.db"), Pooling = false }
            };
            ConfigureKeys(root.FullName, options, pilots);
            await Api.Auth.Program.Main(options.ToArray());
            throw new InvalidOperationException("Auth endpoint capture did not run");
        }
        catch (Captured captured)
        {
            if (captured.Extended != pilots) throw new InvalidDataException("Unexpected Auth inventory profile");
            return captured.Count;
        }
        finally
        {
            root.Delete(true);
        }
    }

    private static void ConfigureKeys(string root, List<string> options, bool pilots)
    {
        string FileAt(string name) => Path.Combine(root, name);
        using var issuer = RSA.Create(2048);
        File.WriteAllText(FileAt("private.pem"), issuer.ExportPkcs8PrivateKeyPem());
        File.WriteAllText(FileAt("public.pem"), issuer.ExportSubjectPublicKeyInfoPem());
        options.AddRange([
            "--Authorization:Jwt:PrivateKeyPath=" + FileAt("private.pem"),
            "--Authorization:Jwt:PublicKeyPath=" + FileAt("public.pem"),
            "--Authorization:Jwt:Issuer=inventory",
            "--Authorization:Jwt:Audience=account-fixture",
            "--Authorization:Jwt:EnableKeyRing=true"
        ]);

        var ring = Directory.CreateDirectory(FileAt("ring")).FullName;
        var password = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        using var wrapping = RSA.Create(2048);
        var request = new CertificateRequest("CN=Auth smoke test", wrapping, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        using var cert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(7));
        File.WriteAllBytes(FileAt("wrap.pfx"), cert.Export(X509ContentType.Pfx, password));
        File.WriteAllText(FileAt("wrap.password"), password);
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(ring, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            foreach (var name in new[] { "private.pem", "wrap.pfx", "wrap.password" })
                File.SetUnixFileMode(FileAt(name), UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        options.AddRange([
            "--Authorization:DataProtection:Enabled=true",
            "--Authorization:DataProtection:KeyRingPath=" + ring,
            "--Authorization:DataProtection:CertificatePath=" + FileAt("wrap.pfx"),
            "--Authorization:DataProtection:CertificatePasswordPath=" + FileAt("wrap.password")
        ]);
        if (!pilots) return;

        using var peer = RSA.Create(2048);
        using var provisioner = RSA.Create(2048);
        File.WriteAllText(FileAt("peer.pem"), peer.ExportSubjectPublicKeyInfoPem());
        File.WriteAllText(FileAt("provisioner.pem"), provisioner.ExportSubjectPublicKeyInfoPem());
        var account = Guid.NewGuid();
        options.AddRange([
            "--Authorization:WorkloadTrust:Enabled=true",
            "--Authorization:WorkloadTrust:Grants:0:IdentityId=" + Guid.NewGuid(),
            "--Authorization:WorkloadTrust:Grants:0:PublicKeyPath=" + FileAt("peer.pem"),
            "--Authorization:WorkloadTrust:Grants:0:Audience=" + Api.Auth.IdentityOperationsPilotApi.Audience,
            "--Authorization:WorkloadTrust:Grants:0:Scopes:0=" + Api.Auth.IdentityOperationsPilotApi.Scope,
            "--Authorization:TrustPublication:PackagePath=" + FileAt("trust.json"),
            "--Authorization:TrustPublication:ProvisionerPublicKeyPath=" + FileAt("provisioner.pem"),
            "--Authorization:IdentityOperationsPilot:Enabled=true",
            "--Authorization:MfaPilot:Enabled=true",
            "--Authorization:MfaPilot:Realm=inventory",
            "--Authorization:MfaPilot:Accounts:0=" + account,
            "--Authorization:PasskeyPilot:Enabled=true",
            "--Authorization:PasskeyPilot:Realm=inventory",
            "--Authorization:PasskeyPilot:Origin=https://localhost:7443",
            "--Authorization:PasskeyPilot:Accounts:0=" + account,
            "--Authorization:KycStatusPilot:Enabled=true",
            "--Authorization:KycStatusPilot:Accounts:0=" + account
        ]);
    }
}
