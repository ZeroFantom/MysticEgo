using System.Globalization;
using System.Text.Json;
using Models.Autorization.Services;

namespace MysticEgo.Api.Orchestra;

// Reject unknown keys, duplicate categories, unsafe numbers and unbounded history.
public static class IdentityMetricsContract
{
    private static readonly string[] Codes=["source-unavailable","stale-observation","reconcile-conflict",
        "invalid-observation","source-timeout","reconcile-failure","obsolete-attempt","lease-expired"];
    private static readonly string[] Durations=["under-1s","1-5s","over-5s","unknown"];
    private static bool Shape(JsonElement x,int count)=>x.ValueKind==JsonValueKind.Object&&x.EnumerateObject().Count()==count;
    private static string? Read(JsonElement x,string name)=>x.TryGetProperty(name,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString():null;
    private static bool Band(string? s)=>s is "none" or "1-9" or "10-99" or "100+";
    private static long Count(JsonElement x,string name)=>x.TryGetProperty(name,out var v)&&v.ValueKind==JsonValueKind.Number&&
        v.TryGetInt64(out var n)&&n is >=0 and <=1000000000?n:throw new FormatException("Invalid metric count");
    private static JsonElement[] Array(JsonElement x,string name,int count)
        =>x.TryGetProperty(name,out var v)&&v.ValueKind==JsonValueKind.Array&&v.GetArrayLength()==count?
            v.EnumerateArray().ToArray():throw new FormatException("Invalid metric array");

    public static IdentityMetricsSnapshot? Parse(JsonElement root)
    {
        if(!Shape(root,8)||Read(root,"mode")!="diagnostic-pilot")return null;
        var health=Read(root,"workerHealth");var fresh=Read(root,"freshReplicas");var stale=Read(root,"staleReplicas");
        var quarantine=Read(root,"quarantined");
        if(health is not ("observed" or "iteration-failed" or "stale" or "unknown" or "not-configured")||
            !Band(fresh)||!Band(stale)||!Band(quarantine)||
            (health is "observed" or "iteration-failed")!=(fresh!="none")||
            (fresh=="none"&&stale!="none")!=(health=="stale"))return null;
        try
        {
            DateTime? previous=null;
            var hours=Array(root,"hours",24).Select(x=>{
                var stamp=Shape(x,4)?Read(x,"hourUtc"):null;
                if(!DateTime.TryParseExact(stamp,"yyyy-MM-dd'T'HH':00:00'Z'",CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal|DateTimeStyles.AdjustToUniversal,out var hour)||
                    previous is DateTime last&&hour!=last.AddHours(1))throw new FormatException("Invalid hour");
                previous=hour;
                return new IdentityMetricsHour(stamp!,Count(x,"completed"),Count(x,"retrying"),Count(x,"dead"));
            }).ToArray();
            var errors=Array(root,"errors",8).Select((x,i)=>{
                if(!Shape(x,2)||Read(x,"code")!=Codes[i])throw new FormatException("Invalid error category");
                return new IdentityMetricsError(Codes[i],Count(x,"count"));
            }).ToArray();
            var durations=Array(root,"durations",4).Select((x,i)=>{
                if(!Shape(x,2)||Read(x,"band")!=Durations[i])throw new FormatException("Invalid duration category");
                return new IdentityMetricsDuration(Durations[i],Count(x,"count"));
            }).ToArray();
            var failures=hours.Sum(x=>x.Retrying+x.Dead);
            if(errors.Sum(x=>x.Count)!=failures||durations.Sum(x=>x.Count)!=failures+hours.Sum(x=>x.Completed))return null;
            return new("diagnostic-pilot",hours,errors,durations,quarantine!,health!,fresh!,stale!);
        }
        catch(FormatException){return null;}
        catch(ArgumentOutOfRangeException){return null;}
    }
}
