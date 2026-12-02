using System.IdentityModel.Tokens.Jwt;
using System.Security.Cryptography;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Configuration;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;

internal static class JwtKeyRingSmoke
{
    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("jwt-ring-");
        try
        {
            (string Private,string Public) Create(string name)
            {
                using var rsa=RSA.Create(2048);
                var privatePath=Path.Combine(dir.FullName,name+".private.pem");
                var publicPath=Path.Combine(dir.FullName,name+".public.pem");
                File.WriteAllText(privatePath,rsa.ExportPkcs8PrivateKeyPem());
                File.WriteAllText(publicPath,rsa.ExportSubjectPublicKeyInfoPem());
                return(privatePath,publicPath);
            }
            var old=Create("old");
            var next=Create("next");
            var foreign=Create("foreign");
            var user=new User{Login="ring-fixture"};
            var sid=Guid.NewGuid();
            JwtOptions Config(string pub,string? priv=null,string[]? additional=null,string? legacy=null,bool ring=true)
                =>new(){Issuer="ring-fixture",Audience="ring-clients",PublicKeyPath=pub,PrivateKeyPath=priv,
                    EnableKeyRing=ring,AdditionalPublicKeyPaths=additional??[],LegacyUnkeyedPublicKeyPath=legacy};
            string Issue(JwtOptions opts)=>new JwtTokenService(opts).GenerateAccessToken(user,[],sessionId:sid).Token;
            bool Accept(JwtOptions opts,string token)=>new JwtTokenService(opts).ValidateToken(token)?.FindFirst("mystic_session")?.Value==sid.ToString("D");
            void Require(bool value,string message){if(!value)throw new Exception(message);}
            var legacy=Issue(Config(old.Public,old.Private,ring:false));
            var oldToken=Issue(Config(old.Public,old.Private));
            var nextToken=Issue(Config(next.Public,next.Private));
            var foreignToken=Issue(Config(foreign.Public,foreign.Private));
            var oldKid=new JwtSecurityTokenHandler().ReadJwtToken(oldToken).Header.Kid;
            var nextKid=new JwtSecurityTokenHandler().ReadJwtToken(nextToken).Header.Kid;
            Require(oldKid?.Length==43&&nextKid?.Length==43&&oldKid!=nextKid,"Stable distinct RSA key identifiers required");
            var overlap=Config(next.Public,additional:[old.Public],legacy:old.Public);
            Require(Accept(overlap,oldToken)&&Accept(overlap,nextToken)&&Accept(overlap,legacy),"Overlap must preserve old, next and explicitly pinned legacy tokens");
            Require(!Accept(overlap,foreignToken),"Unknown key accepted");
            var retired=Config(next.Public);
            Require(Accept(retired,nextToken)&&!Accept(retired,oldToken)&&!Accept(retired,legacy),"Retired keys must no longer validate");
            var wrongAudience=Config(next.Public,additional:[old.Public]);wrongAudience.Audience="other-service";
            Require(!Accept(wrongAudience,nextToken),"Audience isolation lost");
            // Sign with a trusted old key while advertising the new key identifier.
            var forgedCredentials=JwtSigningKeys.SigningKey(Config(old.Public,old.Private));
            forgedCredentials.Key.KeyId=nextKid;
            var forged=new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
                issuer:"ring-fixture",audience:"ring-clients",notBefore:DateTime.UtcNow.AddSeconds(-1),
                expires:DateTime.UtcNow.AddMinutes(1),signingCredentials:forgedCredentials));
            Require(new JwtTokenService(overlap).ValidateToken(forged)==null,"Mismatched key ID fell back to another trusted key");
            foreach(var invalid in new[]{
                Config(next.Public,additional:[next.Public]),
                Config(next.Public,legacy:foreign.Public),
                Config(next.Private),
                Config(next.Public,additional:Enumerable.Repeat(old.Public,8).ToArray())})
            {
                try{_=JwtSigningKeys.ValidationParameters(invalid);}
                catch(InvalidOperationException){continue;}
                throw new Exception("Invalid trust ring configuration accepted");
            }
            try{_=JwtSigningKeys.SigningKey(Config(next.Public,old.Private));}
            catch(InvalidOperationException){Console.WriteLine("JWT trust ring smoke passed (key IDs, overlap, retirement, legacy pinning, invalid configuration)");return;}
            throw new Exception("Mismatched active signing key accepted");
        }
        finally {try{dir.Delete(true);}catch{}}
    }
}
