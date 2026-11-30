using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Models.Autorization.Security;

/// <summary>Explicit Auth-only persistent Data Protection key ring.
/// Shared storage must be provisioned and secured by the operator; no automatic key export.</summary>
public static class AuthKeyRing
{
    public const string ApplicationName="MysticEgo.Auth";
    public static bool Configure(IServiceCollection services,IConfiguration config)
    {
        var builder=services.AddDataProtection().SetApplicationName(ApplicationName);
        if(!config.GetValue<bool>("Authorization:DataProtection:Enabled"))return false;
        var path=config["Authorization:DataProtection:KeyRingPath"]??"";
        var certificatePath=config["Authorization:DataProtection:CertificatePath"]??"";
        var passwordPath=config["Authorization:DataProtection:CertificatePasswordPath"]??"";
        if(!Path.IsPathFullyQualified(path)||!Directory.Exists(path)||
           !Path.IsPathFullyQualified(certificatePath)||!File.Exists(certificatePath)||
           !Path.IsPathFullyQualified(passwordPath)||!File.Exists(passwordPath))
            throw new InvalidOperationException("Auth key ring requires provisioned absolute storage and certificate paths");
        // Reject unprotected local secret files on Unix. ACLs, mount and ancestor permissions
        // are deployment responsibilities; Windows ACLs require separate provisioning checks.
        if(!OperatingSystem.IsWindows())
        {
            const UnixFileMode shared=UnixFileMode.GroupRead|UnixFileMode.GroupWrite|UnixFileMode.GroupExecute|
                UnixFileMode.OtherRead|UnixFileMode.OtherWrite|UnixFileMode.OtherExecute;
            foreach(var item in new[]{path,certificatePath,passwordPath})
                if((File.GetUnixFileMode(item)&shared)!=0)
                    throw new InvalidOperationException("Auth key ring paths must be private");
        }
        var password=File.ReadAllText(passwordPath).TrimEnd('\r','\n');
        if(password.Length is <1 or >1024)throw new InvalidOperationException("Invalid Auth key ring certificate password");
        var cert=X509CertificateLoader.LoadPkcs12FromFile(certificatePath,password,X509KeyStorageFlags.EphemeralKeySet);
        try
        {
            using var rsa=cert.GetRSAPrivateKey();
            var now=DateTime.UtcNow;
            if(rsa is null||rsa.KeySize<2048||cert.NotBefore.ToUniversalTime()>now||
                cert.NotAfter.ToUniversalTime()<=now.AddDays(1))
                throw new InvalidOperationException("Auth key ring certificate must contain a valid RSA private key");
            // Keep the certificate alive for Data Protection options; the host owns its lifetime.
            services.AddSingleton(new CertificateLifetime(cert));
            builder.PersistKeysToFileSystem(new DirectoryInfo(path))
                .ProtectKeysWithCertificate(cert)
                .UnprotectKeysWithAnyCertificate(cert);
            return true;
        }
        catch{cert.Dispose();throw;}
    }

    private sealed class CertificateLifetime(X509Certificate2 certificate):IDisposable
    {
        public void Dispose()=>certificate.Dispose();
    }
}
