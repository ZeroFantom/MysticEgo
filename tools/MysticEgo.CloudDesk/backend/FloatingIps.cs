using System.Text.Json.Nodes;

sealed partial class CloudDesk {
    // GET /api/v1/floating-ips has no pagination parameters. Only disclose
    // counts from a complete snapshot, never the addresses or the provider error.
    static async Task<JsonObject?> FloatingIpSummary(Func<Task<JsonNode>> request) {
        try {
            if(await request() is not JsonObject response ||
               response["ips"] is not JsonArray rows || response["meta"] is not JsonObject meta ||
               meta["total"] is not JsonValue count || !count.TryGetValue<int>(out var total) || total!=rows.Count) return null;
            var ids=new HashSet<Guid>();
            int unbound=0;
            foreach(var node in rows) {
                if(node is not JsonObject row || !Guid.TryParseExact(S(row,"id"),"D",out var id) ||
                   id==Guid.Empty || !ids.Add(id) ||
                   row["ip"] is not JsonValue address || !address.TryGetValue<string>(out var ip) ||
                   !System.Net.IPAddress.TryParse(ip,out _) ||
                   !row.TryGetPropertyValue("resource_type",out var type) ||
                   !row.TryGetPropertyValue("resource_id",out var resource)) return null;
                // Missing fields do not have the same meaning as two explicit nulls.
                if(type is null && resource is null) { unbound++; continue; }
                if(type is not JsonValue value || !value.TryGetValue<string>(out var kind) ||
                   kind is not ("server" or "balancer" or "database" or "network") ||
                   resource is not JsonValue key ||
                   !(key.TryGetValue<long>(out var n) && n>0 ||
                     key.TryGetValue<string>(out var text) && !string.IsNullOrWhiteSpace(text))) return null;
            }
            return new JsonObject{["total"]=total,["unbound"]=unbound};
        } catch(Exception) {
            // This optional read must not suppress account and balance data.
            return null;
        }
    }

    static async Task<int> FloatingIpSelftest() {
        int passed=0;
        async Task Check(string scenario,string json,int? total=null,int? unbound=null) {
            var result=await FloatingIpSummary(()=>Task.FromResult(JsonNode.Parse(json)!));
            if(total is null ? result!=null :
               result?.Count!=2 || result["total"]?.GetValue<int>()!=total || result["unbound"]?.GetValue<int>()!=unbound)
                throw new Exception("Timeweb IP selftest failed: "+scenario);
            passed++;
        }
        const string free="""{"id":"00000000-0000-4000-8000-000000000001","ip":"192.0.2.1","resource_type":null,"resource_id":null}""";
        const string bound="""{"id":"00000000-0000-4000-8000-000000000002","ip":"192.0.2.2","resource_type":"server","resource_id":12}""";
        static string Reply(string rows,int total=1)=>$$"""{"meta":{"total":{{total}}},"ips":[{{rows}}]}""";
        await Check("empty",Reply("",0),0,0);
        await Check("unbound",Reply(free),1,1);
        await Check("mixed",Reply(free+","+bound,2),2,1);
        await Check("server",Reply(bound),1,0);
        foreach(var kind in new[]{"balancer","database","network"})
            await Check(kind,Reply(bound.Replace("server",kind).Replace(":12",":\"test-id\"")),1,0);
        await Check("partial",Reply(bound,2));
        await Check("overfull",Reply(free,0));
        await Check("duplicate",Reply(bound+","+bound,2));
        await Check("wrong root",Reply("",0).Replace("\"ips\"","\"floating_ips\""));
        await Check("missing total","""{"meta":{},"ips":[]}""");
        await Check("wrong total type","""{"meta":{"total":"0"},"ips":[]}""");
        foreach(var field in new[]{"id","ip","resource_type","resource_id"})
            await Check("missing "+field,Reply(free.Replace("\""+field+"\"","\"other\"")));
        await Check("malformed IP",Reply(free.Replace("192.0.2.1","invalid")));
        await Check("null IP",Reply(free.Replace("\"192.0.2.1\"","null")));
        await Check("missing resource",Reply(bound.Replace(":12",":null")));
        await Check("missing type",Reply(bound.Replace("\"server\"","null")));
        await Check("unknown resource type",Reply(bound.Replace("server","unknown")));
        await Check("invalid resource id",Reply(bound.Replace(":12",":false")));
        if(await FloatingIpSummary(()=>Task.FromException<JsonNode>(new HttpRequestException("private response")))!=null)
            throw new Exception("Timeweb IP selftest failed: request");
        return passed+1;
    }
}
