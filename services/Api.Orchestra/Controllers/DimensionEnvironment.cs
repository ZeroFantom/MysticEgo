namespace MysticEgo.Api.Orchestra.Controllers;

/// <summary>Room-scoped, data-only scene layout. No uploaded code, external assets or URLs.</summary>
public sealed record SceneObject(Guid Id,string Kind,double X,double Z,int Yaw,bool Active=true);
public sealed record DimensionEnvironment(string Theme,long Revision,SceneObject[] Objects)
{
    public static DimensionEnvironment Default()=>new("astral",0,[]);
    public bool Valid()=>Theme is ("astral" or "garden" or "lounge" or "sanctuary")&&Revision>=0&&Revision<long.MaxValue&&
        Objects is {Length:<=12}&&Objects.All(x=>x is not null&&x.Id!=Guid.Empty&&x.Kind is ("bench" or "table" or "lantern" or "crystal" or "plant")&&
            double.IsFinite(x.X)&&double.IsFinite(x.Z)&&Math.Abs(x.X)<=4.5&&Math.Abs(x.Z)<=4.5&&x.Yaw is >=0 and <360&&x.Yaw%45==0)&&
        Objects.Select(x=>x.Id).Distinct().Count()==Objects.Length;
    public DimensionEnvironment Copy()=>this with {Objects=Objects.ToArray()};
}
