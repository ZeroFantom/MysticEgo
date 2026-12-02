using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Autorization.Security;

internal static class AuthKeyRingSmoke
{
    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("auth-ring-fixture-");
        try
        {
            var ring=Directory.CreateDirectory(Path.Combine(dir.FullName,"ring")).FullName;
            var certPath=Path.Combine(dir.FullName,"wrap.pfx");
            var passwordPath=Path.Combine(dir.FullName,"wrap.password");
            const string password="fixture-only-certificate-password";
            using var rsa=RSA.Create(2048);
            var request=new CertificateRequest("CN=Auth test only",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            using var cert=request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1),DateTimeOffset.UtcNow.AddDays(7));
            File.WriteAllBytes(certPath,cert.Export(X509ContentType.Pfx,password));
            File.WriteAllText(passwordPath,password);
            if(!OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(ring,UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute);
                foreach(var path in new[]{certPath,passwordPath})
                    File.SetUnixFileMode(path,UnixFileMode.UserRead|UnixFileMode.UserWrite);
            }
            var values=new Dictionary<string,string?>{
                ["Authorization:DataProtection:Enabled"]="true",
                ["Authorization:DataProtection:KeyRingPath"]=ring,
                ["Authorization:DataProtection:CertificatePath"]=certPath,
                ["Authorization:DataProtection:CertificatePasswordPath"]=passwordPath};
            ServiceProvider Build()
            {
                var services=new ServiceCollection();
                services.AddLogging();
                if(!AuthKeyRing.Configure(services,new ConfigurationBuilder().AddInMemoryCollection(values).Build()))
                    throw new Exception("Auth key ring disabled");
                return services.BuildServiceProvider();
            }
            string ciphertext;
            using(var first=Build())
                ciphertext=first.GetRequiredService<IDataProtectionProvider>().CreateProtector("fixture","realm","account").Protect("synthetic-value");
            var files=Directory.GetFiles(ring,"key-*.xml");
            if(files.Length==0||files.Any(p=>!File.ReadAllText(p).Contains("encryptedSecret",StringComparison.Ordinal)))
                throw new Exception("Auth key ring did not persist encrypted keys");
            using(var second=Build())
            {
                var protector=second.GetRequiredService<IDataProtectionProvider>();
                if(protector.CreateProtector("fixture","realm","account").Unprotect(ciphertext)!="synthetic-value")
                    throw new Exception("Replica could not decrypt persistent Auth data");
                try{protector.CreateProtector("fixture","foreign","account").Unprotect(ciphertext);throw new Exception("Wrong purpose decrypted Auth data");}
                catch(CryptographicException){}
            }
            values["Authorization:DataProtection:KeyRingPath"]="relative";
            try{using var invalid=Build();throw new Exception("Relative Auth key ring accepted");}
            catch(InvalidOperationException){}
            values["Authorization:DataProtection:KeyRingPath"]=ring;
            if(!OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(passwordPath,UnixFileMode.UserRead|UnixFileMode.GroupRead);
                try{using var invalid=Build();throw new Exception("Shared password file accepted");}
                catch(InvalidOperationException){}
            }
            Console.WriteLine("Auth key ring smoke passed (encrypted persistence, replica restart and purpose isolation)");
        }
        finally{try{dir.Delete(true);}catch{}}
    }
}
