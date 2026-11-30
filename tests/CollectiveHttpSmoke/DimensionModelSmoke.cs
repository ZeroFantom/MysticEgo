using System.Buffers.Binary;
using System.Text;
using MysticEgo.Api.Orchestra.Controllers;
internal static class DimensionModelSmoke
{
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Room model: "+reason);}
    // Minimal policy fixture, not a renderable humanoid.
    private static byte[] Glb(string extra="",bool redistribution=true){
        var json="""
        {"asset":{"version":"2.0"},"buffers":[{"byteLength":4}],"extensionsUsed":["VRMC_vrm"],"extensions":{"VRMC_vrm":{"specVersion":"1.0","humanoid":{},"meta":{"name":"Fixture","authors":["Author"],"licenseUrl":"https://vrm.dev/licenses/1.0/","avatarPermission":"everyone","commercialUsage":"corporation","allowRedistribution":true}}}}
        """;
        if(!redistribution)json=json.Replace("\"allowRedistribution\":true","\"allowRedistribution\":false");
        if(extra.Length>0)json=json[..^1]+","+extra+"}";
        var data=Encoding.UTF8.GetBytes(json);var size=(data.Length+3)&~3;var bytes=new byte[20+size+12];
        void Put(int offset,uint value)=>BinaryPrimitives.WriteUInt32LittleEndian(bytes.AsSpan(offset),value);
        Put(0,0x46546C67);Put(4,2);Put(8,(uint)bytes.Length);Put(12,(uint)size);Put(16,0x4E4F534A);
        bytes.AsSpan(20,size).Fill(32);data.CopyTo(bytes,20);Put(20+size,4);Put(24+size,0x004E4942);
        return bytes;
    }
    public static void Run(){
        var good=Glb();Check(DimensionModelPolicy.Credit(good)=="Fixture · Author","metadata and credit");
        Check(DimensionModelPolicy.Credit(Glb(redistribution:false)) is null,"redistribution denied");
        Check(DimensionModelPolicy.Credit(Glb("\"images\":[{\"uri\":\"https://example.invalid/a\"}]")) is null,"external texture denied");
        Check(DimensionModelPolicy.Credit(Glb("\"nodes\":[{\"children\":[1]},{\"children\":[0]}]")) is null,"cycle denied");
        Check(DimensionModelPolicy.Credit(Glb("\"accessors\":[{\"count\":100001}]")) is null,"accessor limit");
        Check(DimensionModelPolicy.Credit(good[..^1]) is null,"truncation");
        var rooms=new ParallelDimensions(TimeProvider.System);
        var a=new ParallelDimensions.Person(Guid.NewGuid(),"Owner");var b=new ParallelDimensions.Person(Guid.NewGuid(),"Friend");
        var id=rooms.Create(a,"Model",[b],true)!.Value;
        Check(!rooms.ShareModel(id,b.Id,good)&&rooms.ShareModel(id,a.Id,good),"accepted membership required");
        var model=rooms.Read(id,a.Id)!.Members.Single().PersonalModelId!.Value;
        Check(rooms.ReadModel(id,b.Id,model) is null,"pending invitation denied download");
        Check(rooms.Accept(id,b.Id)&&rooms.ReadModel(id,b.Id,model)!.SequenceEqual(good),"accepted member download");
        Check(rooms.Export(id)!.Members.All(m=>m.PersonalModelId is null&&m.ModelCredit is null),"no model data persisted");
        var restart=new ParallelDimensions(TimeProvider.System);restart.Restore([rooms.Export(id)!]);
        Check(restart.ReadModel(id,b.Id,model) is null,"no model restored");
        Check(rooms.RevokeModel(id,a.Id)&&rooms.ReadModel(id,b.Id,model) is null,"revocation");
        Check(rooms.Read(id,b.Id)!.Members.All(m=>m.PersonalModelId is null),"fallback after revocation");
    }
}
