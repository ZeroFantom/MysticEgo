using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace MysticEgo.Api.Orchestra.Funding;

public sealed record PaymentSecretScope(Guid Owner,string ShopId,bool Test);
public sealed record EncryptedPaymentSecret(int Version,string KeyId,string Nonce,string Ciphertext,string Tag);

// Cryptographic primitive only. The server must authorize merchant access independently.
// Master keys are externally provisioned, never persisted by this component.
public sealed class PaymentSecretCipher : IDisposable
{
    private readonly byte[] key;
    private readonly string keyId;
    private readonly object gate=new();
    private bool disposed;
    public PaymentSecretCipher(string keyId,byte[] masterKey)
    {
        if(!ValidId(keyId)||masterKey is null||masterKey.Length!=32)throw new ArgumentException("Invalid key configuration");
        this.keyId=keyId;key=masterKey.ToArray();
    }
    private static bool ValidId(string? id)=>id is {Length:>0 and <=64}&&id.All(c=>char.IsAsciiLetterOrDigit(c)||c is '-' or '_');
    private static byte[] Context(PaymentSecretScope scope,string id)
    {
        if(scope is null||scope.Owner==Guid.Empty||scope.ShopId is not {Length:>0 and <=32}||!scope.ShopId.All(c=>c is >= '0' and <= '9'))
            throw new ArgumentException("Invalid payment secret scope");
        return JsonSerializer.SerializeToUtf8Bytes(new[]{"mysticego.payment-secret.v1","yookassa",scope.Owner.ToString("D"),scope.ShopId,scope.Test?"test":"live",id});
    }
    public EncryptedPaymentSecret Encrypt(PaymentSecretScope scope,ReadOnlySpan<byte> secret)
    {
        if(secret.Length is <1 or >512)throw new ArgumentException("Invalid secret length");
        var aad=Context(scope,keyId);
        lock(gate){
            ObjectDisposedException.ThrowIf(disposed,this);
            var nonce=RandomNumberGenerator.GetBytes(12);
            var ciphertext=new byte[secret.Length];var tag=new byte[16];
            using var aes=new AesGcm(key,16);
            aes.Encrypt(nonce,secret,ciphertext,tag,aad);
            return new(1,keyId,Convert.ToBase64String(nonce),Convert.ToBase64String(ciphertext),Convert.ToBase64String(tag));
        }
    }
    // Caller owns the returned plaintext and must zero it after use.
    public byte[] Decrypt(PaymentSecretScope scope,EncryptedPaymentSecret envelope)
    {
        if(envelope is null||envelope.Version!=1||envelope.KeyId!=keyId||
           envelope.Nonce is not {Length:16}||envelope.Tag is not {Length:24}||
           envelope.Ciphertext is not {Length:>0 and <=684})throw new CryptographicException("Invalid secret envelope");
        var aad=Context(scope,keyId);
        var nonce=Convert.FromBase64String(envelope.Nonce);var tag=Convert.FromBase64String(envelope.Tag);
        var ciphertext=Convert.FromBase64String(envelope.Ciphertext);
        if(nonce.Length!=12||tag.Length!=16||ciphertext.Length is <1 or >512)throw new CryptographicException("Invalid secret envelope");
        lock(gate){
            ObjectDisposedException.ThrowIf(disposed,this);
            var plain=new byte[ciphertext.Length];
            try{using var aes=new AesGcm(key,16);aes.Decrypt(nonce,ciphertext,tag,plain,aad);return plain;}
            catch{CryptographicOperations.ZeroMemory(plain);throw;}
        }
    }
    public void Dispose(){lock(gate){if(disposed)return;CryptographicOperations.ZeroMemory(key);disposed=true;}}
}
