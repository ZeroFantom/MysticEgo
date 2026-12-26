namespace Models.Autorization.Domain.Entities;

/// <summary>Durable provider cursor and bounded worker lease. No token, provider URL, event body or identity data.</summary>
public sealed class MessengerPollCheckpoint
{
    public string Provider {get;set;}="";
    public string BotId {get;set;}="";
    public string? Cursor {get;set;}
    public DateTime? CursorUpdatedUtc {get;set;}
    public Guid? Owner {get;set;}
    public DateTime? LeaseUntilUtc {get;set;}
}
