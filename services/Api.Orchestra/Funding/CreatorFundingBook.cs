namespace MysticEgo.Api.Orchestra.Funding;

public sealed record CreatorGoal(Guid Id,string Title,long Target);
public sealed record CreatorContribution(Guid CreatorId,string Provider,string OperationId,Guid GoalId,long Amount);
public sealed record CreatorReturn(Guid CreatorId,string Provider,string OperationId,string OriginalOperationId,long Amount);
public sealed record CreatorGoalProgress(Guid Id,string Title,long Target,long Confirmed,long Refunded,long Raised);

// Pure isolated accounting projection. A trusted caller must establish recipient identity
// and verify settlement before invoking it. This is NOT a webhook or public API.
public sealed record CreatorFundingSnapshot(CreatorGoal[] Goals,CreatorContribution[] Contributions,CreatorReturn[] Returns);

public sealed class CreatorFundingBook(Guid owner)
{
    private readonly object gate=new();
    private readonly Dictionary<Guid,CreatorGoal> goals=new();
    private readonly Dictionary<(string,string),CreatorContribution> contributions=new();
    private readonly Dictionary<(string,string),CreatorReturn> returns=new();
    private const long MaxAmount=1_000_000_000_000;
    private static bool Text(string? s,int max)=>s is {Length:>0}&&s.Length<=max&&s.Trim()==s&&!s.Any(char.IsControl);
    private static bool Provider(string p)=>p is "cloudtips" or "yookassa" or "manual";
    private bool Full=>contributions.Count+returns.Count>=10000;
    public bool AddGoal(CreatorGoal g)
    {
        if(owner==Guid.Empty||g is null||g.Id==Guid.Empty||!Text(g.Title,100)||g.Target is <=0 or >MaxAmount)return false;
        lock(gate)return goals.Count<100&&goals.TryAdd(g.Id,g);
    }
    public ImportResult Confirm(CreatorContribution e)
    {
        if(e is null||owner==Guid.Empty||e.CreatorId!=owner||!Provider(e.Provider)||!Text(e.OperationId,160)||e.Amount is <=0 or >MaxAmount)return ImportResult.Invalid;
        lock(gate){
            var key=(e.Provider,e.OperationId);
            if(contributions.TryGetValue(key,out var old))return old==e?ImportResult.Duplicate:ImportResult.Conflict;
            if(returns.ContainsKey(key))return ImportResult.Conflict;
            if(Full||!goals.ContainsKey(e.GoalId))return ImportResult.Invalid;
            contributions.Add(key,e);return ImportResult.Added;
        }
    }
    public ImportResult ConfirmReturn(CreatorReturn e)
    {
        if(e is null||owner==Guid.Empty||e.CreatorId!=owner||!Provider(e.Provider)||!Text(e.OperationId,160)||!Text(e.OriginalOperationId,160)||e.Amount is <=0 or >MaxAmount)return ImportResult.Invalid;
        lock(gate){
            var key=(e.Provider,e.OperationId);
            if(returns.TryGetValue(key,out var old))return old==e?ImportResult.Duplicate:ImportResult.Conflict;
            if(contributions.ContainsKey(key))return ImportResult.Conflict;
            if(Full||!contributions.TryGetValue((e.Provider,e.OriginalOperationId),out var original))return ImportResult.Invalid;
            var previous=returns.Values.Where(r=>r.Provider==e.Provider&&r.OriginalOperationId==e.OriginalOperationId).Sum(r=>r.Amount);
            if(e.Amount>original.Amount-previous)return ImportResult.Invalid;
            returns.Add(key,e);return ImportResult.Added;
        }
    }
    public CreatorFundingSnapshot Snapshot(){lock(gate)return new(goals.Values.ToArray(),contributions.Values.ToArray(),returns.Values.ToArray());}
    public static CreatorFundingBook Restore(Guid owner,CreatorFundingSnapshot snapshot)
    {
        if(owner==Guid.Empty||snapshot is null||snapshot.Goals is null||snapshot.Contributions is null||snapshot.Returns is null||
           snapshot.Goals.Length>100||(long)snapshot.Contributions.Length+snapshot.Returns.Length>10000)
            throw new InvalidOperationException("Invalid creator funding snapshot");
        var book=new CreatorFundingBook(owner);
        foreach(var goal in snapshot.Goals)if(!book.AddGoal(goal))throw new InvalidOperationException("Invalid stored goal");
        foreach(var row in snapshot.Contributions)if(book.Confirm(row)!=ImportResult.Added)throw new InvalidOperationException("Invalid stored contribution");
        foreach(var row in snapshot.Returns)if(book.ConfirmReturn(row)!=ImportResult.Added)throw new InvalidOperationException("Invalid stored return");
        return book;
    }
    public CreatorGoalProgress[] List(){lock(gate)return goals.Keys.Select(id=>Progress(id)!).ToArray();}
    public CreatorGoalProgress? Progress(Guid id)
    {
        lock(gate){
            if(!goals.TryGetValue(id,out var goal))return null;
            var confirmed=contributions.Values.Where(c=>c.GoalId==id).Sum(c=>c.Amount);
            var refunded=returns.Values.Where(r=>contributions[(r.Provider,r.OriginalOperationId)].GoalId==id).Sum(r=>r.Amount);
            return new(id,goal.Title,goal.Target,confirmed,refunded,confirmed-refunded);
        }
    }
}
