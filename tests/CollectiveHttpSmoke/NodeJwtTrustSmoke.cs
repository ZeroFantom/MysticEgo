using System.IdentityModel.Tokens.Jwt;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Models.Autorization.Configuration;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using MysticEgo.Distributed;

internal static class NodeJwtTrustSmoke
{
    private sealed class Clock:TimeProvider
    {
        private long stamp;
        public override long TimestampFrequency=>TimeSpan.TicksPerSecond;
        public override long GetTimestamp()=>stamp;
        public void Advance()=>stamp+=TimeSpan.FromSeconds(6).Ticks;
    }

    public static void Run()
    {
        var dir=Directory.CreateTempSubdirectory("node-jwt-trust-");
        try
        {
            (string Public,string Private,string Pem,string Kid) Key(string name)
            {
                using var rsa=RSA.Create(2048);
                var pem=rsa.ExportSubjectPublicKeyInfoPem();
                var pub=Path.Combine(dir.FullName,name+".pub.pem");
                var priv=Path.Combine(dir.FullName,name+".private.pem");
                File.WriteAllText(pub,pem);
                File.WriteAllText(priv,rsa.ExportPkcs8PrivateKeyPem());
                return(pub,priv,pem,JwtSigningKeys.ParsePublic(pem).KeyId);
            }
            var old=Key("old");var next=Key("next");var foreign=Key("foreign");
            var fixture=new User{Login="node-trust-fixture"};
            string Issue((string Public,string Private,string Pem,string Kid) key,string audience="fixture")
                =>new JwtTokenService(new JwtOptions{Issuer="fixture",Audience=audience,EnableKeyRing=true,
                    PublicKeyPath=key.Public,PrivateKeyPath=key.Private}).GenerateAccessToken(fixture,[]).Token;
            var oldToken=Issue(old);var nextToken=Issue(next);var foreignToken=Issue(foreign);
            var wrongAudience=Issue(next,"wrong-audience");
            var ring=JwtSigningKeys.ValidationParameters(new JwtOptions{Issuer="fixture",Audience="fixture",
                EnableKeyRing=true,PublicKeyPath=old.Public,AdditionalPublicKeyPaths=[next.Public]});
            var events=new JwtBearerEvents();
            var bearer=new JwtBearerOptions{Events=events,MapInboundClaims=false,TokenValidationParameters=new()
            {
                ValidateIssuer=true,ValidIssuer="fixture",ValidateAudience=true,ValidAudience="fixture",
                ValidateLifetime=true,ValidateIssuerSigningKey=true,ClockSkew=TimeSpan.FromSeconds(9)
            }};
            NodeJwtTrust.Apply(bearer,ring);
            void Require(bool ok,string message){if(!ok)throw new Exception(message);}
            bool Accept(string token)
            {
                try{return new JwtSecurityTokenHandler().ValidateToken(token,bearer.TokenValidationParameters,out _).Identity?.IsAuthenticated==true;}
                catch(SecurityTokenException){return false;}
            }
            Require(ReferenceEquals(bearer.Events,events)&&!bearer.MapInboundClaims&&
                bearer.TokenValidationParameters.ClockSkew==TimeSpan.FromSeconds(9),"Node bearer policy overwritten");
            Require(Accept(oldToken)&&Accept(nextToken)&&!Accept(foreignToken)&&!Accept(wrongAudience),"Node static trust ring isolation");
            var manifestPath=Path.Combine(dir.FullName,"trust.json");
            var clock=new Clock();
            void Write(long generation,string[] keys,string? legacy=null)
                =>File.WriteAllText(manifestPath,JsonSerializer.Serialize(new{generation,publicKeys=keys,legacyKid=legacy}));
            Write(1,[old.Pem]);
            var manifest=new RsaPublicTrustManifest(manifestPath,clock);
            bearer.TokenValidationParameters.IssuerSigningKeyResolver=(_,_,kid,_)=>manifest.Resolve(kid);
            Require(Accept(oldToken)&&!Accept(nextToken),"Initial manifest");
            Write(2,[old.Pem,next.Pem],old.Kid);
            clock.Advance();
            Require(Accept(oldToken)&&Accept(nextToken)&&manifest.Resolve(null).Single().KeyId==old.Kid,"Manifest overlap");
            Write(3,[next.Pem]);clock.Advance();
            Require(Accept(nextToken)&&!Accept(oldToken)&&!manifest.Resolve(null).Any(),"Manifest retirement");
            Write(2,[old.Pem,next.Pem]);clock.Advance();
            Require(!Accept(oldToken)&&!Accept(nextToken),"Manifest rollback did not fail closed");
            Write(4,[next.Pem]);clock.Advance();
            Require(Accept(nextToken),"Manifest recovery");
            Write(4,[old.Pem]);clock.Advance();
            Require(!Accept(oldToken)&&!Accept(nextToken),"Reused generation accepted");
            File.WriteAllText(manifestPath,"{");clock.Advance();
            Require(!Accept(nextToken),"Malformed manifest did not fail closed");
            Write(5,[next.Pem]);clock.Advance();
            Require(Accept(nextToken)&&!Accept(wrongAudience),"Recovery after malformed manifest");
            File.Delete(manifestPath);clock.Advance();
            Require(!Accept(nextToken),"Missing manifest did not fail closed");
            var badConfig=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
                ["Authorization:Jwt:EnableKeyRing"]="true",["Authorization:Jwt:PublicKeyPath"]=old.Public,
                ["Authorization:Jwt:PrivateKeyPath"]=old.Private}).Build();
            try{NodeJwtTrust.Configure(new ServiceCollection(),badConfig);}
            catch(InvalidOperationException){Console.WriteLine("Node JWT trust smoke passed (policy preservation, rotation, hot reload, rollback and fail-closed)");return;}
            throw new Exception("Node accepted private key configuration");
        }
        finally{try{dir.Delete(true);}catch{}}
    }
}
