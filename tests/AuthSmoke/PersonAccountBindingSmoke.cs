using Microsoft.EntityFrameworkCore;
using Models.Autorization.Data;
using Models.Autorization.Domain.Entities;

internal static class PersonAccountBindingSmoke
{
    public static async Task Run()
    {
        var dir=Directory.CreateTempSubdirectory("person-binding-fixture-");
        try
        {
            var options=new DbContextOptionsBuilder<AuthDbContext>()
                .UseSqlite("Data Source="+Path.Combine(dir.FullName,"auth.db")).Options;
            await using(var db=new AuthDbContext(options))
                await db.Database.EnsureCreatedAsync();
            await RunProvider(options);
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            try{dir.Delete(true);}catch{}
        }
    }

    // Only called on disposable SQLite and dedicated empty-at-start PostgreSQL smoke databases.
    public static async Task RunProvider(DbContextOptions<AuthDbContext> options)
    {
        var first=new User{Login="person-binding-first",PasswordHash="fixture"};
        var second=new User{Login="person-binding-second",PasswordHash="fixture"};
        var third=new User{Login="person-binding-third",PasswordHash="fixture"};
        var person=Guid.NewGuid();
        var now=DateTime.UtcNow;
        await using(var db=new AuthDbContext(options))
        {
            // Age evidence has a foreign key to the binding table on PostgreSQL.
            await db.Database.ExecuteSqlRawAsync("DROP TABLE person_age_evidence");
            await db.Database.ExecuteSqlRawAsync("DROP TABLE person_account_bindings");
            await AccountSecuritySchema.UpgradeAsync(db,default);
            await AccountSecuritySchema.UpgradeAsync(db,default);
            db.Users.AddRange(first,second,third);
            await db.SaveChangesAsync();
            if(await db.Set<PersonAccountBinding>().AnyAsync())
                throw new Exception("Existing users must not be automatically bound or verified");
        }
        async Task<bool> Bind(Guid personId,Guid userId)
        {
            await using var db=new AuthDbContext(options);
            db.Set<PersonAccountBinding>().Add(new(){PersonId=personId,UserId=userId,CreatedUtc=now});
            try{await db.SaveChangesAsync();return true;}
            catch(DbUpdateException ex) when(
                ex.InnerException is Npgsql.PostgresException {SqlState:"23505"} ||
                ex.InnerException is Microsoft.Data.Sqlite.SqliteException {SqliteErrorCode:19,SqliteExtendedErrorCode:1555 or 2067})
            {return false;}
        }
        var competing=await Task.WhenAll(Bind(person,first.Id),Bind(person,second.Id));
        if(competing.Count(x=>x)!=1)
            throw new Exception("One canonical person must bind to exactly one account");
        var winner=competing[0]?first.Id:second.Id;
        if(await Bind(Guid.NewGuid(),winner))
            throw new Exception("An account must not bind to a second canonical person");
        var otherPerson=Guid.NewGuid();
        if(!await Bind(otherPerson,third.Id))
            throw new Exception("Independent canonical person rejected");
        await using(var db=new AuthDbContext(options))
        {
            var bindings=await db.Set<PersonAccountBinding>().AsNoTracking().ToListAsync();
            if(bindings.Count!=2||!bindings.Any(x=>x.PersonId==person&&x.UserId==winner)||
                !bindings.Any(x=>x.PersonId==otherPerson&&x.UserId==third.Id))
                throw new Exception("Canonical bindings did not persist correctly");
            if(await db.Users.CountAsync(x=>x.Id==first.Id||x.Id==second.Id||x.Id==third.Id)!=3)
                throw new Exception("Duplicate binding must not delete or merge users");
        }
        // A binding is not evidence that KYC occurred and grants no token, root key or entitlement.
        await KycLifecycleSmoke.RunProvider(options);
        Console.WriteLine("Person account binding smoke passed (additive schema, concurrent unique person, unique account, no auto-enrollment)");
    }
}
