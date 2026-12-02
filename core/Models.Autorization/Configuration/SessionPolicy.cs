namespace Models.Autorization.Configuration;

public sealed class SessionPolicy
{
    // Opt in only after all Auth replicas and refresh clients are compatible.
    public bool DetectRefreshReplay { get; set; }
    public bool RevokeTokensOnPasswordChange { get; set; } = true;
    public bool RevokeTokensOnDeactivate { get; set; } = true;
}