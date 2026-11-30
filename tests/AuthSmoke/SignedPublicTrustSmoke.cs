using System.Security.Cryptography;
using System.Text.Json;
using Models.Autorization.Security;

internal static class SignedPublicTrustSmoke
{
    private sealed class Clock:TimeProvider
    {
        private long ticks;
        private readonly DateTimeOffset epoch=new(2026,1,1,0,0,0,TimeSpan.Zero);
        public override long TimestampFrequency=>TimeSpan.TicksPerSecond;
        public override long GetTimestamp()=>ticks;
        public override DateTimeOffset GetUtcNow()=>epoch.AddTicks(ticks);
        public void Advance(int seconds)=>ticks+=TimeSpan.FromSeconds(seconds).Ticks;
    }

    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("signed-public-trust-");
        try
        {
            using var root=RSA.Create(2048);using var wrongRoot=RSA.Create(2048);
            using var old=RSA.Create(2048);using var next=RSA.Create(2048);
            var oldPem=old.ExportSubjectPublicKeyInfoPem();var nextPem=next.ExportSubjectPublicKeyInfoPem();
            var oldKid=JwtSigningKeys.ParsePublic(oldPem).KeyId;var nextKid=JwtSigningKeys.ParsePublic(nextPem).KeyId;
            var rootPem=root.ExportSubjectPublicKeyInfoPem();
            var clock=new Clock();var cache=Path.Combine(dir.FullName,"publication.json");
            SignedPublicTrust Open()=>new(rootPem,"fixture-issuer","fixture-audience",cache,clock);
            var verifier=Open();
            byte[] Package(long generation,string[] keys,RSA? signer=null,string issuer="fixture-issuer",
                long? expires=null,string? legacyKid=null)
            {
                var manifest=JsonSerializer.SerializeToUtf8Bytes(new{generation,publicKeys=keys,legacyKid});
                var payload=JsonSerializer.SerializeToUtf8Bytes(new{issuer,audience="fixture-audience",
                    expiresUnix=expires??clock.GetUtcNow().ToUnixTimeSeconds()+3600,manifest});
                var signature=(signer??root).SignData(SignedPublicTrust.SigningInput(payload),HashAlgorithmName.SHA256,RSASignaturePadding.Pss);
                return JsonSerializer.SerializeToUtf8Bytes(new{payload,signature});
            }
            void Require(bool ok,string message){if(!ok)throw new Exception(message);}
            void Reject(byte[] package)
            {
                try{verifier.Accept(package);}
                catch(Exception ex) when(ex is InvalidOperationException or CryptographicException or JsonException or FormatException)
                {
                    Require(!verifier.Resolve(oldKid).Any()&&!verifier.Resolve(nextKid).Any(),"Invalid package left trust active");
                    return;
                }
                throw new Exception("Invalid publication accepted");
            }
            var first=Package(1,[oldPem]);
            Require(!verifier.Resolve(oldKid).Any(),"Unconfirmed startup trusted cache");
            verifier.VerifyForServing(first);
            verifier.Accept(first);
            Require(verifier.Resolve(oldKid).Any()&&!verifier.Resolve(nextKid).Any(),"Initial signed trust");
            var overlap=Package(2,[oldPem,nextPem],legacyKid:oldKid);
            verifier.Accept(overlap);
            Require(verifier.Resolve(oldKid).Any()&&verifier.Resolve(nextKid).Any()&&verifier.Resolve(null).Any(),"Signed overlap");
            var retired=Package(3,[nextPem]);
            verifier.Accept(retired);
            Require(!verifier.Resolve(oldKid).Any()&&verifier.Resolve(nextKid).Any()&&!verifier.Resolve(null).Any(),"Signed retirement");
            verifier=Open();
            Require(!verifier.Resolve(nextKid).Any(),"Restart bypassed fresh publication confirmation");
            Reject(overlap); // Durable generation checkpoint across a normal restart.
            verifier.Accept(retired);
            Reject(Package(3,[oldPem]));
            Reject(Package(4,[nextPem],wrongRoot));
            Reject(Package(4,[nextPem],issuer:"foreign-issuer"));
            Reject(Package(4,[rootPem]));
            Reject(Package(4,[nextPem],expires:clock.GetUtcNow().ToUnixTimeSeconds()-1));
            Reject(Package(4,[nextPem],expires:clock.GetUtcNow().ToUnixTimeSeconds()+86401));
            verifier.Accept(Package(4,[nextPem]));
            clock.Advance(61);
            Require(!verifier.Resolve(nextKid).Any(),"Stale trust accepted without confirmation");
            var shortLease=Package(5,[nextPem],expires:clock.GetUtcNow().ToUnixTimeSeconds()+10);
            verifier.Accept(shortLease);clock.Advance(11);
            Require(!verifier.Resolve(nextKid).Any(),"Expired publication accepted");
            verifier=Open();
            Reject(retired);
            verifier.Accept(Package(6,[nextPem]));
            Require(verifier.Resolve(nextKid).Any(),"Recovery after expiry failed");
            Console.WriteLine("Signed public trust smoke passed (root pin, realm, overlap, retirement, restart rollback, freshness and expiry)");
        }
        finally{try{dir.Delete(true);}catch{}}
    }
}
