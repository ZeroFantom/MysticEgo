using Models.Data;
using System.Security.Cryptography;
using MysticEgo.Api.Orchestra.Funding;
internal static class PaymentVaultStorageSmoke
{
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Payment vault: "+reason);}
    public static async Task Run()
    {
        var tmp=Directory.CreateTempSubdirectory("payment-vault-").FullName;
        var key=RandomNumberGenerator.GetBytes(32);byte[] secret=[1,2,3,4,5];
        try{
            using var cipher=new PaymentSecretCipher("test-1",key);
            var cs="Data Source="+Path.Combine(tmp,"node.db");
            var db=new PaymentVaultStorage(new DynamicEntityStore(cs));
            var scope=new PaymentSecretScope(Guid.NewGuid(),"12345",true);
            Check(await db.Put(scope,0,secret,cipher)==ImportResult.Added,"initial write");
            Check(await db.Put(scope,0,secret,cipher)==ImportResult.Conflict,"stale write");
            var restart=new PaymentVaultStorage(new DynamicEntityStore(cs));
            Check(await restart.Status(scope)==new PaymentVaultStatus(1,true,"test-1"),"durable status");
            Check(!(await restart.Status(scope with{Test=false})).Stored,"mode isolation");
            Check(!(await restart.Status(scope with{Owner=Guid.NewGuid()})).Stored,"owner isolation");
            using var rotated=new PaymentSecretCipher("test-2",key);
            Check(await restart.Put(scope,1,secret,rotated)==ImportResult.Added,"replace");
            Check(await restart.Status(scope)==new PaymentVaultStatus(2,true,"test-2"),"new key id");
            Check(await restart.Revoke(scope,1)==ImportResult.Conflict,"stale revoke");
            Check(await restart.Revoke(scope,2)==ImportResult.Added,"revoke");
            var final=new PaymentVaultStorage(new DynamicEntityStore(cs));
            Check(await final.Status(scope)==new PaymentVaultStatus(3,false,null),"durable tombstone");
            Check(await final.Put(scope,0,secret,cipher)==ImportResult.Conflict,"no stale resurrection");
        }finally{CryptographicOperations.ZeroMemory(key);CryptographicOperations.ZeroMemory(secret);try{Directory.Delete(tmp,true);}catch(IOException){}}
    }
}
