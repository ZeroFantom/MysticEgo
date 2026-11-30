using System.Buffers.Binary;
using System.Text.Json;

namespace MysticEgo.Api.Orchestra.Controllers;

// Conservative first pilot, not a full glTF security validator or proof of copyright.
public static class DimensionModelPolicy
{
    public const int MaxBytes=4*1024*1024;
    public const int TotalBytes=32*1024*1024;
    private static uint U(ReadOnlySpan<byte> b,int offset)=>BinaryPrimitives.ReadUInt32LittleEndian(b[offset..]);
    private static string? String(JsonElement e,string key)=>e.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString():null;
    private static bool SafeText(string? value,int limit)=>value is {Length:>0}&&value.Length<=limit&&!value.Any(char.IsControl);
    private static readonly HashSet<string> Extensions=new(StringComparer.Ordinal){"VRMC_vrm","VRMC_materials_mtoon","VRMC_springBone","VRMC_node_constraint","KHR_materials_unlit"};
    private static bool Inspect(JsonElement e){
        if(e.ValueKind==JsonValueKind.Object){
            var keys=new HashSet<string>(StringComparer.Ordinal);
            foreach(var p in e.EnumerateObject()){
                if(!keys.Add(p.Name)||p.Name=="uri"||p.Name=="extras")return false;
                if(p.Name=="extensions"&&(p.Value.ValueKind!=JsonValueKind.Object||p.Value.EnumerateObject().Any(x=>!Extensions.Contains(x.Name))))return false;
                if(!Inspect(p.Value))return false;
            }
        }else if(e.ValueKind==JsonValueKind.Array){if(e.GetArrayLength()>4096)return false;foreach(var v in e.EnumerateArray())if(!Inspect(v))return false;}
        return true;
    }
    public static string? Credit(byte[] bytes){
        if(bytes.Length is <32 or >MaxBytes)return null;
        try{
            var b=bytes.AsSpan();
            if(U(b,0)!=0x46546C67||U(b,4)!=2||U(b,8)!=bytes.Length||U(b,16)!=0x4E4F534A)return null;
            var size=U(b,12);if(size<2||size>512*1024||size%4!=0||20+size+8>bytes.Length)return null;
            var end=20+(int)size;
            if(U(b,end+4)!=0x004E4942||U(b,end)!=bytes.Length-end-8)return null;
            using var doc=JsonDocument.Parse(bytes.AsMemory(20,(int)size),new JsonDocumentOptions{MaxDepth=48});
            var root=doc.RootElement;if(root.ValueKind!=JsonValueKind.Object||!Inspect(root))return null;
            // Start without textures, animations or compressed geometry; these require separate sandboxed validation.
            foreach(var key in new[]{"images","textures","animations"})if(root.TryGetProperty(key,out var list)&&(list.ValueKind!=JsonValueKind.Array||list.GetArrayLength()!=0))return null;
            foreach(var key in new[]{"extensionsUsed","extensionsRequired"})if(root.TryGetProperty(key,out var ex)&&(ex.ValueKind!=JsonValueKind.Array||ex.EnumerateArray().Any(x=>x.ValueKind!=JsonValueKind.String||!Extensions.Contains(x.GetString()!))))return null;
            if(!root.TryGetProperty("buffers",out var buffers)||buffers.ValueKind!=JsonValueKind.Array||buffers.GetArrayLength()!=1||
                !buffers[0].TryGetProperty("byteLength",out var length)||!length.TryGetInt32(out var declared)||declared<1||declared>bytes.Length-end-8||bytes.Length-end-8-declared>3)return null;
            foreach(var (key,max) in new[]{("nodes",256),("meshes",64),("materials",64),("skins",8),("accessors",512),("bufferViews",512)})
                if(root.TryGetProperty(key,out var values)&&(values.ValueKind!=JsonValueKind.Array||values.GetArrayLength()>max))return null;
            if(root.TryGetProperty("nodes",out var nodes)){
                var parent=new int[nodes.GetArrayLength()];Array.Fill(parent,-1);
                for(var i=0;i<parent.Length;i++){
                    if(!nodes[i].TryGetProperty("children",out var children))continue;
                    if(children.ValueKind!=JsonValueKind.Array)return null;
                    foreach(var child in children.EnumerateArray()){
                        if(!child.TryGetInt32(out var n)||n<0||n>=parent.Length||n==i||parent[n]!=-1)return null;
                        parent[n]=i;
                    }
                }
                for(var i=0;i<parent.Length;i++){
                    var seen=new HashSet<int>();for(var j=i;j!=-1;j=parent[j])if(!seen.Add(j))return null;
                }
            }
            if(root.TryGetProperty("meshes",out var meshes)){
                var count=0;foreach(var m in meshes.EnumerateArray()){
                    if(!m.TryGetProperty("primitives",out var primitives)||primitives.ValueKind!=JsonValueKind.Array)return null;
                    count+=primitives.GetArrayLength();if(count>128)return null;
                }
            }
            if(root.TryGetProperty("accessors",out var accessors)){
                long count=0;
                foreach(var a in accessors.EnumerateArray()){
                    if(!a.TryGetProperty("count",out var n)||!n.TryGetInt32(out var c)||c<1||c>100000||a.TryGetProperty("sparse",out _))return null;
                    count+=c;if(count>300000)return null;
                }
            }
            if(!root.TryGetProperty("extensions",out var extensions)||!extensions.TryGetProperty("VRMC_vrm",out var vrm)||String(vrm,"specVersion")!="1.0"||
               !vrm.TryGetProperty("humanoid",out _)||!vrm.TryGetProperty("meta",out var meta))return null;
            if(String(meta,"licenseUrl")!="https://vrm.dev/licenses/1.0/"||String(meta,"avatarPermission")!="everyone"||
               !meta.TryGetProperty("allowRedistribution",out var allowed)||allowed.ValueKind!=JsonValueKind.True||
               String(meta,"commercialUsage")!="corporation"||meta.TryGetProperty("otherLicenseUrl",out _)||meta.TryGetProperty("thirdPartyLicenses",out _))return null;
            if(!SafeText(String(meta,"name"),120)||!meta.TryGetProperty("authors",out var authors)||authors.ValueKind!=JsonValueKind.Array||authors.GetArrayLength() is <1 or >5)return null;
            var names=authors.EnumerateArray().Select(x=>x.ValueKind==JsonValueKind.String?x.GetString():null).ToArray();
            if(names.Any(x=>!SafeText(x,80)))return null;
            return String(meta,"name")+" · "+string.Join(", ",names);
        }catch(Exception e) when(e is JsonException or InvalidOperationException or ArgumentException or OverflowException){return null;}
    }
}
