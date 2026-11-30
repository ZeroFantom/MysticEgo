using System.Security.Cryptography;
using MysticEgo.Api.Orchestra.Funding;
internal static class PaymentSecretCipherSmoke
{
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Payment secret cipher: "+reason);}
    private static void Reject(Action action){try{action();}catch(CryptographicException){return;}throw new Exception("Accepted invalid envelope");}
    public static void Run()
    {
        var key=RandomNumberGenerator.GetBytes(32);
        using var cipher=new PaymentSecretCipher("pilot-1",key);
        var scope=new PaymentSecretScope(Guid.NewGuid(),"12345",true);
        byte[] secret=[1,2,3,4,5];
        var envelope=cipher.Encrypt(scope,secret);
        var another=cipher.Encrypt(scope,secret);
        Check(envelope.Nonce!=another.Nonce,"random nonce");
        var plain=cipher.Decrypt(scope,envelope);
        try{Check(plain.SequenceEqual(secret),"roundtrip");}finally{CryptographicOperations.ZeroMemory(plain);}
        Reject(()=>cipher.Decrypt(scope with{Owner=Guid.NewGuid()},envelope));
        Reject(()=>cipher.Decrypt(scope with{ShopId="12346"},envelope));
        Reject(()=>cipher.Decrypt(scope with{Test=false},envelope));
        var tag=Convert.FromBase64String(envelope.Tag);tag[0]^=1;
        Reject(()=>cipher.Decrypt(scope,envelope with{Tag=Convert.ToBase64String(tag)}));
        using var wrong=new PaymentSecretCipher("pilot-1",RandomNumberGenerator.GetBytes(32));
        Reject(()=>wrong.Decrypt(scope,envelope));
        using var rotated=new PaymentSecretCipher("pilot-2",key);
        Reject(()=>rotated.Decrypt(scope,envelope));
        CryptographicOperations.ZeroMemory(key);
        CryptographicOperations.ZeroMemory(secret);
    }
}
