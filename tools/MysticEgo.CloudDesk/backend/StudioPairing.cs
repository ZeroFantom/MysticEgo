using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

sealed partial class CloudDesk
{
    static Guid StudioGuid(JsonObject args,string field)
        =>Guid.TryParseExact(S(args,field),"D",out var id)&&id!=Guid.Empty?id:throw new ArgumentException("Некорректный "+field);
    static string StudioFingerprint(RSA key)=>Convert.ToHexString(SHA256.HashData(key.ExportSubjectPublicKeyInfo())).ToLowerInvariant();
    static void CheckStudioPath(string path)
    {
        if(new FileInfo(path).LinkTarget is not null||
           ((File.Exists(path)||Directory.Exists(path))&&(File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0))
            throw new IOException("Небезопасный путь хранилища идентичности студии.");
    }
    RSA LoadStudioKey(Guid studio,Guid instance,bool create)
    {
        if(studio==instance)throw new ArgumentException("StudioId и InstanceId должны различаться.");
        CheckStudioPath(State);Init();
        var dir=Path.Combine(State,"studio-identities");
        CheckStudioPath(dir);Directory.CreateDirectory(dir);
        if(!OperatingSystem.IsWindows())File.SetUnixFileMode(dir,Private|UnixFileMode.UserExecute);
        var path=Path.Combine(dir,studio.ToString("N")+"-"+instance.ToString("N")+".key");
        CheckStudioPath(path);
        var rsa=RSA.Create();
        try {
            if(!File.Exists(path))
            {
                if(!create)throw new InvalidOperationException("Сначала создайте отдельный ключ кандидата.");
                rsa.KeySize=3072;
                var raw=rsa.ExportPkcs8PrivateKey();
                byte[]? stored=null;
                var temporary=path+"."+Guid.NewGuid().ToString("N")+".tmp";
                var created=false;
                try {
                    stored=OperatingSystem.IsWindows()?ProtectedData.Protect(raw,null,DataProtectionScope.CurrentUser):raw;
                    var options=new FileStreamOptions{Mode=FileMode.CreateNew,Access=FileAccess.Write,Share=FileShare.None};
                    if(!OperatingSystem.IsWindows())options.UnixCreateMode=Private;
                    using(var stream=new FileStream(temporary,options)){created=true;stream.Write(stored);stream.Flush(true);}
                    File.Move(temporary,path,overwrite:false);created=false;
                } finally {
                    if(created)File.Delete(temporary);
                    CryptographicOperations.ZeroMemory(raw);
                    if(stored is not null&&!ReferenceEquals(stored,raw))CryptographicOperations.ZeroMemory(stored);
                }
                return rsa;
            }
            if(!OperatingSystem.IsWindows()&&(File.GetUnixFileMode(path)&~Private)!=0)
                throw new IOException("Файл ключа должен быть доступен только владельцу.");
            using var existing=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
            if(existing.Length is <=0 or >16384)throw new IOException("Некорректный размер файла ключа.");
            var encoded=new byte[(int)existing.Length];existing.ReadExactly(encoded);
            byte[]? decoded=null;
            try {
                decoded=OperatingSystem.IsWindows()?ProtectedData.Unprotect(encoded,null,DataProtectionScope.CurrentUser):encoded;
                rsa.ImportPkcs8PrivateKey(decoded,out var used);
                if(used!=decoded.Length||rsa.KeySize!=3072)throw new CryptographicException("Некорректный ключ кандидата.");
            } finally {
                CryptographicOperations.ZeroMemory(encoded);
                if(decoded is not null&&!ReferenceEquals(decoded,encoded))CryptographicOperations.ZeroMemory(decoded);
            }
            return rsa;
        } catch {rsa.Dispose();throw;}
    }
    object StudioIdentity(JsonObject args)
    {
        var studio=StudioGuid(args,"studioId");var instance=StudioGuid(args,"instanceId");
        using var key=LoadStudioKey(studio,instance,true);
        return new {studioId=studio,instanceId=instance,publicKey=Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()),fingerprint=StudioFingerprint(key)};
    }
    static bool ValidStudioChallenge(string challenge,Guid studio,Guid instance,Guid initiatorStudio,Guid initiatorPrimary,string kind,string fingerprint,DateTimeOffset now)
    {
        if(challenge.Length is <1 or >2048||challenge.Contains('\r')||challenge.Contains('\0')||
           studio==Guid.Empty||instance==Guid.Empty||initiatorStudio==Guid.Empty||initiatorPrimary==Guid.Empty||
           studio==instance||initiatorStudio==initiatorPrimary||instance==initiatorPrimary||instance==initiatorStudio||studio==initiatorPrimary||
           kind is not ("replica" or "peer")||(kind=="replica")!=(studio==initiatorStudio))return false;
        var lines=challenge.Split('\n');
        bool Id(int i,Guid expected)=>Guid.TryParseExact(lines[i],"D",out var actual)&&actual==expected;
        return lines.Length==10&&lines[0]=="MysticEgo.StudioRegistration.v1"&&
            Id(1,initiatorStudio)&&Id(2,initiatorPrimary)&&
            Guid.TryParseExact(lines[3],"D",out var registration)&&registration!=Guid.Empty&&
            lines[4]==kind&&Id(5,studio)&&Id(6,instance)&&lines[7]==fingerprint&&
            long.TryParse(lines[8],System.Globalization.NumberStyles.None,System.Globalization.CultureInfo.InvariantCulture,out var expires)&&
            expires>now.ToUnixTimeSeconds()&&expires<=now.AddMinutes(16).ToUnixTimeSeconds()&&
            lines[9].Length==64&&lines[9].All(Uri.IsHexDigit);
    }
    object StudioProof(JsonObject args)
    {
        if(args["confirmed"]?.GetValue<bool>()!=true)throw new InvalidOperationException("Требуется явное подтверждение подписания.");
        var studio=StudioGuid(args,"studioId");var instance=StudioGuid(args,"instanceId");
        var initiatingStudio=StudioGuid(args,"initiatorStudioId");var initiatingPrimary=StudioGuid(args,"initiatorPrimaryId");
        var kind=S(args,"kind");
        var challenge=args["challenge"]?.GetValue<string>()??"";
        using var key=LoadStudioKey(studio,instance,false);
        if(!ValidStudioChallenge(challenge,studio,instance,initiatingStudio,initiatingPrimary,kind,StudioFingerprint(key),DateTimeOffset.UtcNow))
            throw new InvalidOperationException("Запрос истёк, изменён или не соответствует указанной студии, экземпляру и ключу.");
        return new {signature=Convert.ToBase64String(key.SignData(Encoding.UTF8.GetBytes(challenge),HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1)),kind};
    }
    static object StudioPairingSelftest()
    {
        using var key=RSA.Create(2048);
        var studio=Guid.NewGuid();var primary=Guid.NewGuid();var instance=Guid.NewGuid();var now=DateTimeOffset.UtcNow;
        var fingerprint=StudioFingerprint(key);
        var challenge=$"MysticEgo.StudioRegistration.v1\n{studio:D}\n{primary:D}\n{Guid.NewGuid():D}\nreplica\n{studio:D}\n{instance:D}\n{fingerprint}\n{now.AddMinutes(15).ToUnixTimeSeconds()}\n{new string('A',64)}";
        bool Valid(string text,Guid target,string role,DateTimeOffset at)=>ValidStudioChallenge(text,studio,target,studio,primary,role,fingerprint,at);
        if(!Valid(challenge,instance,"replica",now)||Valid(challenge,instance,"peer",now)||
           Valid(challenge,Guid.NewGuid(),"replica",now)||Valid(challenge,instance,"replica",now.AddMinutes(16))||
           Valid(challenge+"\n",instance,"replica",now)||Valid("unrelated payload",instance,"replica",now)||
           Valid(challenge.Replace(fingerprint,new string('a',64)),instance,"replica",now))
            throw new Exception("Studio pairing validation failed.");
        var signature=key.SignData(Encoding.UTF8.GetBytes(challenge),HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
        if(!key.VerifyData(Encoding.UTF8.GetBytes(challenge),signature,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1))
            throw new Exception("Studio pairing signature failed.");
        return new {ok=true};
    }
}
