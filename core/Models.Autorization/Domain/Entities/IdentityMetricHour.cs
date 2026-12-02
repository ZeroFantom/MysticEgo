namespace Models.Autorization.Domain.Entities;

// Global hourly technical counters only. No account, provider, event or lease reference.
public sealed class IdentityMetricHour
{
    public DateTime HourUtc { get; set; }
    public string Outcome { get; set; } = "";
    public string ErrorCode { get; set; } = "";
    public string DurationBand { get; set; } = "";
    public long Count { get; set; }
}
