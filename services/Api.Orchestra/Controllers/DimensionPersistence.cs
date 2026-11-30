using Models.Data;

namespace MysticEgo.Api.Orchestra.Controllers;

[Entity("mysticego.collective.dimension",2)]
public sealed class DimensionRecord
{
    [EntityKey] public Guid Id {get;set;}
    public Guid Owner {get;set;}
    public string Name {get;set;}="";
    public ParallelDimensions.Avatar[] Members {get;set;}=[];
    public ParallelDimensions.Person[] Invited {get;set;}=[];
    public ParallelDimensions.Message[] Messages {get;set;}=[];
    public DimensionEnvironment? Environment {get;set;}
    private static bool Text(string? value,int max)=>value is {Length:>0}&&value.Length<=max&&!value.Any(char.IsControl);
    public bool Valid()=>(Environment is null||Environment.Valid())&&Id!=Guid.Empty&&Owner!=Guid.Empty&&Text(Name,80)&&
        Members is {Length:>=1 and <=8}&&Invited is {Length:<=7}&&Members.Length+Invited.Length<=8&&
        Members.All(m=>m is not null&&m.Id!=Guid.Empty&&Text(m.Name,120)&&double.IsFinite(m.X)&&double.IsFinite(m.Z)&&double.IsFinite(m.Yaw)&&Math.Abs(m.X)<=5&&Math.Abs(m.Z)<=5&&Math.Abs(m.Yaw)<=360&&m.Palette is ("scout" or "violet" or "amber"))&&
        Invited.All(m=>m is not null&&m.Id!=Guid.Empty&&Text(m.Name,120))&&
        Members.Any(m=>m.Id==Owner)&&Members.Select(m=>m.Id).Concat(Invited.Select(m=>m.Id)).Distinct().Count()==Members.Length+Invited.Length&&
        Messages is {Length:<=100}&&Messages.All(m=>m is not null&&m.Id!=Guid.Empty&&m.Sender!=Guid.Empty&&Text(m.Text,500))&&
        Messages.Select(m=>m.Id).Distinct().Count()==Messages.Length;
}

/// <summary>One Orchestra writer. One atomic row per permanent room. All public registry operations
/// pass through this gate; persistent writes are acknowledged only after storage confirms them.</summary>
public sealed class DimensionPersistence(ParallelDimensions rooms,DynamicEntityStore store,bool enabled)
{
    private readonly SemaphoreSlim gate=new(1,1);
    private bool loaded;
    public bool Enabled=>enabled;
    private async Task Load(CancellationToken ct){
        if(loaded)return;
        if(Enabled)rooms.Restore(await store.ListAsync<DimensionRecord>(201,ct));
        loaded=true;
    }
    private void Invalidate(){loaded=false;rooms.Restore([]);}
    private async Task Save(Guid id,CancellationToken ct){
        var record=rooms.Export(id);
        if(record is not null){
            if(!record.Valid())throw new InvalidOperationException("Invalid dimension state");
            await store.PutAsync(record,ct);
        }else await store.DeleteAsync<DimensionRecord>(id,ct);
    }
    public async Task<T> Read<T>(Func<T> read,CancellationToken ct=default){
        await gate.WaitAsync(ct);
        try{await Load(ct);return read();}
        finally{gate.Release();}
    }
    public async Task<Guid?> Create(Func<Guid?> create,CancellationToken ct=default){
        await gate.WaitAsync(ct);
        try{
            await Load(ct);var id=create();
            if(id is Guid room&&rooms.Export(room) is not null){
                try{if(!Enabled)throw new InvalidOperationException("Permanent dimensions disabled");await Save(room,ct);}
                catch{Invalidate();throw;}
            }
            return id;
        }finally{gate.Release();}
    }
    public async Task<bool> Change(Guid id,Func<bool> change,CancellationToken ct=default){
        await gate.WaitAsync(ct);
        try{
            await Load(ct);var permanent=rooms.Export(id) is not null;
            if(!change())return false;
            if(permanent){
                try{await Save(id,ct);}
                catch{Invalidate();throw;}
            }
            return true;
        }finally{gate.Release();}
    }
}
