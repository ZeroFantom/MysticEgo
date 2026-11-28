namespace MysticEgo.Soul;

/// <summary>Approved sequential historical eras, not reset instructions. Only a trusted
/// simulation producer may request a transition. The successor can require a resolved crisis.</summary>
public sealed record WorldEraDefinition(string WorldId,string EraId,int Ordinal,string Title,
    long MinimumPreviousTicks=0,string? RequiredResolvedEventId=null);
public sealed record WorldEra(WorldEraDefinition Definition,long StartedTick,long StartedRevision,
    long? EndedTick=null,long? EndedRevision=null);
public sealed record AdvanceWorldEra(string WorldId,string ExpectedEraId,string NextEraId):WorldSimulationEvent;
public sealed record WorldEraView(int Ordinal,string Title,long StartedTick,long? EndedTick);

public static class WorldEraPolicy
{
    public const int MaxEras=128;
    public static bool Valid(WorldEraDefinition? d)
    {
        static bool Text(string? s,int max)=>!string.IsNullOrWhiteSpace(s)&&s.Length<=max&&
            s==s.Trim()&&!s.Any(char.IsControl);
        return d is not null&&Text(d.WorldId,256)&&Text(d.EraId,80)&&Text(d.Title,100)&&
            d.Ordinal is >=1 and <=MaxEras&&d.MinimumPreviousTicks>=0&&
            (d.RequiredResolvedEventId is null||Text(d.RequiredResolvedEventId,80))&&
            (d.Ordinal!=1||(d.MinimumPreviousTicks==0&&d.RequiredResolvedEventId is null));
    }

    internal static bool Validate(IReadOnlyList<WorldEra>? eras)
    {
        if(eras is null||eras.Count>MaxEras||eras.Any(e=>e is null||!Valid(e.Definition)||
            e.StartedTick<0||e.StartedRevision<=0||e.EndedTick.HasValue!=e.EndedRevision.HasValue||
            (e.EndedTick is long end&&end<e.StartedTick)||
            (e.EndedRevision is long rev&&rev<=e.StartedRevision)))return false;
        foreach(var group in eras.GroupBy(e=>e.Definition.WorldId,StringComparer.Ordinal))
        {
            var ordered=group.OrderBy(e=>e.Definition.Ordinal).ToArray();
            if(ordered.Select(e=>e.Definition.EraId).Distinct(StringComparer.Ordinal).Count()!=ordered.Length)return false;
            for(var i=0;i<ordered.Length;i++)
            {
                var e=ordered[i];
                if(e.Definition.Ordinal!=i+1)return false;
                if(i==ordered.Length-1){if(e.EndedRevision.HasValue)return false;}
                else if(e.EndedRevision!=ordered[i+1].StartedRevision||e.EndedTick!=ordered[i+1].StartedTick)
                    return false;
                if(i>0&&e.StartedTick-ordered[i-1].StartedTick<e.Definition.MinimumPreviousTicks)return false;
            }
        }
        return true;
    }

    // Store-level defense: existing eras cannot be rewritten/removed, and a boundary
    // is committed at the actual database revision/tick. No arbitrary backdating.
    internal static bool CanPublish(SpiritualWorldSnapshot? previous,SpiritualWorldSnapshot next,long tick,long revision)
    {
        if(!Validate(next.WorldEras))return false;
        var old=(previous?.WorldEras??[]).GroupBy(e=>e.Definition.WorldId,StringComparer.Ordinal)
            .ToDictionary(g=>g.Key,g=>g.OrderBy(e=>e.Definition.Ordinal).ToArray(),StringComparer.Ordinal);
        var incoming=next.WorldEras.GroupBy(e=>e.Definition.WorldId,StringComparer.Ordinal)
            .ToDictionary(g=>g.Key,g=>g.OrderBy(e=>e.Definition.Ordinal).ToArray(),StringComparer.Ordinal);
        if(old.Keys.Any(w=>!incoming.ContainsKey(w)))return false;
        var transitions=0;
        foreach(var (world,list) in incoming)
        {
            if(!old.TryGetValue(world,out var prior))
            {
                if(list.Length!=1||list[0].StartedTick!=tick||list[0].StartedRevision!=revision)return false;
                continue;
            }
            if(list.Length==prior.Length)
            {
                if(!list.SequenceEqual(prior))return false;
                continue;
            }
            if(list.Length!=prior.Length+1||!list.Take(prior.Length-1).SequenceEqual(prior.Take(prior.Length-1))||
                list[^2]!=prior[^1] with {EndedTick=tick,EndedRevision=revision}||
                list[^1].StartedTick!=tick||list[^1].StartedRevision!=revision||++transitions>1)return false;
            var required=list[^1].Definition.RequiredResolvedEventId;
            if(required is not null&&!(previous?.WorldEvents.Any(e=>e.Definition.WorldId==world&&
                e.Definition.EventId==required&&e.Phase==WorldEventPhase.Resolved)??false))return false;
        }
        return true;
    }
}
