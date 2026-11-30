using MysticEgo.Api.Orchestra.Funding;
internal static class CreatorOverlaySmoke
{
    private sealed class Clock:TimeProvider
    {
        public DateTimeOffset Now=DateTimeOffset.FromUnixTimeSeconds(2000000000);
        public override DateTimeOffset GetUtcNow()=>Now;
    }
    private static void Check(bool ok,string reason){if(!ok)throw new Exception("Creator overlay: "+reason);}
    public static void Run()
    {
        var clock=new Clock();var registry=new CreatorOverlayRegistry(clock);
        var owner=Guid.NewGuid();var other=Guid.NewGuid();var goal=Guid.NewGuid();
        var a=registry.Issue(owner,goal)!;var b=registry.Issue(other,goal)!;
        Check(a.Token.Length==64&&a.Token!=b.Token,"unique opaque capabilities");
        var access=registry.Read(a.Token,out var limited);
        Check(access?.Owner==owner&&access.Goal==goal&&!limited,"scope");
        Check(registry.Read(a.Token,out limited)==null&&limited,"throttle");
        Check(registry.Read("bad",out limited)==null&&!limited,"malformed");
        clock.Now=clock.Now.AddSeconds(3);
        Check(registry.Read(a.Token,out limited)==access&&!limited,"poll");
        var replacement=registry.Issue(owner,Guid.NewGuid())!;
        Check(!registry.Current(a.Token,access!)&&registry.Read(a.Token,out _)==null,"rotation");
        registry.Revoke(owner);
        Check(registry.Read(replacement.Token,out _)==null,"revocation");
        Check(registry.Read(b.Token,out _)?.Owner==other,"other unaffected");
        clock.Now=clock.Now.AddHours(12);
        Check(registry.Read(b.Token,out _)==null,"expiration");
        Check(new CreatorOverlayRegistry(clock).Read(b.Token,out _)==null,"restart");
    }
}
