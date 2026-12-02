using System.Security.Cryptography;

var scratch=Path.Combine(Path.GetTempPath(),"mysticego-profile-tests-"+Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(scratch);
try
{
    void Check(bool result,string name){if(!result)throw new Exception("FAILED: "+name);Console.WriteLine("PASS: "+name);}
    void ExpectThrow<T>(Action action,string name) where T:Exception
    {try{action();throw new Exception("FAILED: "+name);}catch(T){Console.WriteLine("PASS: "+name);}}

    Check(InstallerProfiles.Get(new Dictionary<string,string>())=="production","safe default production");
    Check(InstallerProfiles.Get(new Dictionary<string,string>{{"profile","test"}})=="test","explicit test profile");
    ExpectThrow<ArgumentException>(()=>InstallerProfiles.Get(new Dictionary<string,string>{{"profile","unknown"}}),"unknown profile rejected");
    Check(InstallerProfiles.ResolveBootstrapPassword("test")==InstallerProfiles.TestPassword,"test password stable");
    ExpectThrow<ArgumentException>(()=>InstallerProfiles.ValidateTestScope("test",new Dictionary<string,string>{{"auth-url","https://example.invalid"}}),"test remote URL blocked");
    ExpectThrow<ArgumentException>(()=>InstallerProfiles.ValidateTestScope("test",new Dictionary<string,string>(),remote:true),"test SSH blocked");

    var testDir=Path.Combine(scratch,"test");Directory.CreateDirectory(testDir);
    InstallerProfiles.Mark(testDir,"test");InstallerProfiles.ValidateTarget(testDir,"test");
    ExpectThrow<InvalidOperationException>(()=>InstallerProfiles.ValidateTarget(testDir,"production"),"profile cross-grade blocked");

    var first=Path.Combine(testDir,"private.pem");var firstPub=Path.Combine(testDir,"public.pem");
    InstallerProfiles.WriteSigningKeys("test",first,firstPub);
    var testKey=File.ReadAllText(first);
    InstallerProfiles.WriteSigningKeys("test",first,firstPub);
    Check(File.ReadAllText(first)==testKey,"test signing key stable across reinstall");
    ExpectThrow<InvalidOperationException>(()=>InstallerProfiles.WriteSigningKeys("production",first,firstPub),"test key prohibited in production");
    File.Delete(firstPub);
    ExpectThrow<InvalidOperationException>(()=>InstallerProfiles.WriteSigningKeys("test",first,firstPub),"incomplete keypair rejected");

    var prodDir=Path.Combine(scratch,"prod");Directory.CreateDirectory(prodDir);
    var prodPrivate=Path.Combine(prodDir,"private.pem");var prodPublic=Path.Combine(prodDir,"public.pem");
    InstallerProfiles.WriteSigningKeys("production",prodPrivate,prodPublic);
    Check(!File.ReadAllText(prodPrivate).Equals(testKey,StringComparison.Ordinal),"production key freshly generated");
    var unchanged=File.ReadAllText(prodPrivate);
    InstallerProfiles.WriteSigningKeys("production",prodPrivate,prodPublic);
    Check(unchanged==File.ReadAllText(prodPrivate),"production key never rotates silently");

    var oldDir=Path.Combine(scratch,"old");Directory.CreateDirectory(oldDir);File.WriteAllText(Path.Combine(oldDir,"existing.env"),"legacy");
    ExpectThrow<InvalidOperationException>(()=>InstallerProfiles.ValidateTarget(oldDir,"production"),"legacy unmarked directory rejected");
    AcceptanceLab.Validate(new Dictionary<string,string>{{"lab","true"},{"acceptance-lab","true"},{"port-offset","10000"}});
    foreach(var flag in new[]{"output","join","listen-host","ssh","install-services","pack-lab","manifest","auth-url","lm-setup"})
        ExpectThrow<ArgumentException>(()=>AcceptanceLab.Validate(new Dictionary<string,string>{{"lab","true"},{"acceptance-lab","true"},{flag,"fixture"}}),"acceptance rejects "+flag);
    ExpectThrow<ArgumentException>(()=>AcceptanceLab.Validate(new Dictionary<string,string>{{"lab","true"},{"port-offset","0"}}),"acceptance rejects default service ports");
    Check(AcceptanceLab.Roles.Length==6&&AcceptanceLab.Roles.Distinct().Count()==6,"six independent lab roles");
    Check(AcceptanceLab.Inherit("PATH")&&!AcceptanceLab.Inherit("Authorization__ConnectionString")&&
        !AcceptanceLab.Inherit("MYSTICEGO_CENTER_AUTH_URL")&&!AcceptanceLab.Inherit("ASPNETCORE_URLS")&&
        !AcceptanceLab.Inherit("GITHUB_TOKEN"),"acceptance child environment allowlist");
    using(var listener=new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback,0))
    {
        listener.Start();
        ExpectThrow<IOException>(()=>AcceptanceLab.CheckPorts(new[]{((System.Net.IPEndPoint)listener.LocalEndpoint).Port}),"acceptance refuses occupied port");
    }
    await LocalModelContractSmoke.Run();
    Console.WriteLine("All installer profile smoke tests passed.");
}
finally{Directory.Delete(scratch,recursive:true);}
