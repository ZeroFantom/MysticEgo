using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;
using Models.Autorization.Security;
using Models.Autorization.Services;

/// <summary>Synthetic authenticator fixture; no real user/device credential is involved.</summary>
internal static class PasskeyCryptoSmoke
{
    private static string B64(byte[] bytes)=>Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');
    private static byte[] ClientData(PasskeyLedger.Ticket ticket,string type,string origin,bool crossOrigin=false,string? challenge=null)
    {
        using var options=JsonDocument.Parse(ticket.OptionsJson);
        return JsonSerializer.SerializeToUtf8Bytes(new{type,challenge=challenge??options.RootElement.GetProperty("challenge").GetString(),
            origin,crossOrigin});
    }
    private static byte[] AuthData(string rp,byte flags,uint count)
    {
        var counter=new byte[4];BinaryPrimitives.WriteUInt32BigEndian(counter,count);
        return [.. SHA256.HashData(Encoding.UTF8.GetBytes(rp)),flags,.. counter];
    }
    private static string Registration(PasskeyLedger.Ticket ticket,ECDsa key,byte[] id,string origin,string rp,byte flags=0x45)
    {
        // Fixed test-only CBOR encoding of a P-256 COSE EC2 key and "none" attestation.
        var p=key.ExportParameters(false);
        byte[] cose=[0xa5,0x01,0x02,0x03,0x26,0x20,0x01,0x21,0x58,0x20,.. p.Q.X!,0x22,0x58,0x20,.. p.Q.Y!];
        byte[] data=[.. AuthData(rp,flags,0),.. new byte[16],0,(byte)id.Length,.. id,.. cose];
        byte[] att=[.. Convert.FromHexString("A363666D74646E6F6E656761747453746D74A068617574684461746158"),
            (byte)data.Length,.. data];
        return JsonSerializer.Serialize(new{id=B64(id),rawId=B64(id),type="public-key",clientExtensionResults=new{},
            response=new{attestationObject=B64(att),clientDataJSON=B64(ClientData(ticket,"webauthn.create",origin)),
                transports=new[]{"internal"}}});
    }
    private static string Assertion(PasskeyLedger.Ticket ticket,ECDsa key,byte[] id,Guid owner,string origin,string rp,
        uint count,byte flags=0x05,bool crossOrigin=false,string? challenge=null)
    {
        var client=ClientData(ticket,"webauthn.get",origin,crossOrigin,challenge);
        var data=AuthData(rp,flags,count);
        byte[] signed=[.. data,.. SHA256.HashData(client)];
        var signature=key.SignData(signed,HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence);
        return JsonSerializer.Serialize(new{id=B64(id),rawId=B64(id),type="public-key",clientExtensionResults=new{},
            response=new{authenticatorData=B64(data),clientDataJSON=B64(client),signature=B64(signature),
                userHandle=B64(owner.ToByteArray())}});
    }
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        const string realm="passkey-crypto-fixture",origin="https://passkey-crypto.example.invalid",
            rp="passkey-crypto.example.invalid",password="fixture-only-password";
        var hasher=new VersionedPasswordHasher();
        var owner=new User{Login="passkey-crypto-owner",PasswordHash=hasher.Hash(password)};
        var other=new User{Login="passkey-crypto-other",PasswordHash=hasher.Hash(password)};
        var sid=Guid.NewGuid();var otherSid=Guid.NewGuid();var now=DateTimeOffset.UtcNow;
        using var key=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var wrongKey=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var id=RandomNumberGenerator.GetBytes(32);
        var hash=Convert.ToHexString(SHA256.HashData(id)).ToLowerInvariant();
        var protection=new EphemeralDataProtectionProvider();
        await using(var db=new AuthDbContext(options))
        {
            db.Users.AddRange(owner,other);
            db.RefreshTokens.AddRange(new RefreshToken{UserId=owner.Id,SessionId=sid,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)},
                new RefreshToken{UserId=other.Id,SessionId=otherSid,Token=Guid.NewGuid().ToString("N"),ExpiresAt=now.UtcDateTime.AddDays(1)});
            await db.SaveChangesAsync();
        }
        void Require(bool ok,string message){if(!ok)throw new Exception(message);}
        async Task<PasskeyLedger.Ticket> Begin(bool register=false,bool foreign=false)
        {
            await using var db=new AuthDbContext(options);
            return await new PasskeyLedger(db,hasher,realm,origin).BeginAsync(foreign?other.Id:owner.Id,
                foreign?otherSid:sid,password,register,now,default)??throw new Exception("Passkey crypto challenge missing");
        }
        async Task<bool> Finish(PasskeyLedger.Ticket ticket,string json,bool register=false,bool foreign=false)
        {
            await using var db=new AuthDbContext(options);
            return await new PasskeyLedger(db,hasher,realm,origin).CompleteAsync(foreign?other.Id:owner.Id,
                foreign?otherSid:sid,ticket.Id,password,register,json,now,default);
        }
        async Task<bool> Revoke(bool foreign=false,string credential="",string? code=null)
        {
            await using var db=new AuthDbContext(options);
            return await new PasskeyLedger(db,hasher,realm,origin).RevokeAsync(foreign?other.Id:owner.Id,
                foreign?otherSid:sid,password,credential==""?hash:credential,protection,code,now,default);
        }
        var registration=await Begin(true);
        var response=Registration(registration,key,id,origin,rp);
        Require(await Finish(registration,response,true),"Valid none-attestation registration failed");
        Require(!await Finish(registration,response,true),"Registration replay accepted");
        var duplicate=await Begin(true,true);
        Require(!await Finish(duplicate,Registration(duplicate,key,id,origin,rp),true,true),"Credential registered to second account");
        now=now.AddMinutes(6);
        var assertion=await Begin();
        var signed=Assertion(assertion,key,id,owner.Id,origin,rp,1);
        var outcomes=await Task.WhenAll(Finish(assertion,signed),Finish(assertion,signed));
        Require(outcomes.Count(x=>x)==1,"Valid assertion not consumed exactly once");

        async Task Denied(Func<PasskeyLedger.Ticket,string> build,string message)
        {
            now=now.AddMinutes(6);
            var challenge=await Begin();
            Require(!await Finish(challenge,build(challenge)),message);
        }
        await Denied(t=>Assertion(t,key,id,owner.Id,"https://wrong.example.invalid",rp,2),"Wrong origin accepted");
        await Denied(t=>Assertion(t,key,id,owner.Id,origin,"wrong.example.invalid",2),"Wrong RP hash accepted");
        await Denied(t=>Assertion(t,key,id,owner.Id,origin,rp,2,0x01),"Missing UV accepted");
        await Denied(t=>Assertion(t,key,id,owner.Id,origin,rp,2,crossOrigin:true),"Cross-origin iframe accepted");
        await Denied(t=>Assertion(t,key,id,owner.Id,origin,rp,2,challenge:B64(new byte[32])),"Wrong challenge accepted");
        await Denied(t=>Assertion(t,wrongKey,id,owner.Id,origin,rp,2),"Wrong signing key accepted");
        await Denied(t=>Assertion(t,key,id,other.Id,origin,rp,2),"Wrong user handle accepted");
        await Denied(t=>Assertion(t,key,id,owner.Id,origin,rp,1),"Repeated signature counter accepted");
        now=now.AddMinutes(6);
        var next=await Begin();
        Require(await Finish(next,Assertion(next,key,id,owner.Id,origin,rp,2)),"Valid next assertion failed");
        now=now.AddMinutes(6);
        var factorId=Guid.NewGuid();
        var seed=Totp.NewSeed();
        var freshCode=Totp.Compute(seed,now.ToUnixTimeSeconds()/30).ToString("D6",System.Globalization.CultureInfo.InvariantCulture);
        await using(var db=new AuthDbContext(options))
        {
            db.Set<AccountTotpFactor>().Add(new AccountTotpFactor{UserId=owner.Id,FactorId=factorId,Enabled=true,
                ProtectedSeed=new TotpFactorLedger(db,protection,realm).ProtectSeed(owner.Id,factorId,seed)});
            await db.SaveChangesAsync();
            await db.RefreshTokens.Where(x=>x.UserId==owner.Id&&x.SessionId==sid)
                .ExecuteUpdateAsync(s=>s.SetProperty(x=>x.MfaFactorId,(Guid?)factorId));
        }
        CryptographicOperations.ZeroMemory(seed);
        var outstanding=await Begin();
        Require(!await Revoke(true),"Foreign account revoked passkey");
        Require(!await Revoke()&&!await Revoke(code:"invalid"),"Older MFA session bypassed fresh TOTP");
        var revocations=await Task.WhenAll(Revoke(code:freshCode),Revoke(code:freshCode));
        Require(revocations.Count(x=>x)==1,"Concurrent revocation not exactly once");
        Require(!await Finish(outstanding,Assertion(outstanding,key,id,owner.Id,origin,rp,3)),"Revoked passkey assertion accepted");
        await using(var db=new AuthDbContext(options))
        {
            var stored=await db.Set<AccountPasskey>().SingleAsync(x=>x.CredentialHash==hash);
            Require(stored.RevokedUtc!=null&&stored.SignCount==2&&stored.UserId==owner.Id,"Incorrect revoked credential state");
            Require(!await db.RefreshTokens.AnyAsync(x=>x.UserId==owner.Id)&&
                await db.RefreshTokens.AnyAsync(x=>x.UserId==other.Id),"Passkey revocation session isolation failed");
            Require(await db.Set<PasskeyCeremony>().AnyAsync(x=>x.UserId==owner.Id&&x.Consumed&&x.OptionsJson==""),
                "Passkey revocation retained pending ceremony");
        }
        Console.WriteLine("Passkey crypto smoke passed (synthetic registration, signed assertion, RP/UV/origin, replay, counter and revocation)");
    }
}
