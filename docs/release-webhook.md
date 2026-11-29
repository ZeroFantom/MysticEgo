# Event-driven Orchestra release discovery

The updated systemd worker uses `MYSTICEGO_RELEASE_EVENT_ONLY=1`. The timer wakes locally every 120 seconds (+ jitter), maintains local recovery services and writes a worker heartbeat. A verified release event refreshes the public release cache and queues discovery for the next worker tick. The first successful discovery bootstraps the installed node. A fallback check runs after ten minutes without successful discovery. A temporary discovery failure keeps the work queued with cooldown. This is not permission to retry a failed version switch; the existing persistent automatic-attempt guard is preserved.

## One-time configuration

1. Generate a dedicated random webhook secret (at least 32 characters); do not commit it, reuse a GitHub token or include it in logs. Set the Orchestra service configuration `ReleaseWebhook__Secret` through a root-readable systemd EnvironmentFile or another existing protected configuration provider. Reload/restart Orchestra as appropriate.
2. In the GitHub repository settings, create a webhook with payload URL `https://<your-orchestra-host>/api/v1/orchestra/update/release-webhook`, content type `application/json`, the same secret, SSL verification enabled and only the Releases event selected.
3. Verify the webhook configuration in the service center. GitHub ping is acknowledged without queuing a release. Verify a real release delivery in GitHub Recent deliveries; the endpoint accepts only HMAC-SHA256 authenticated published events from ZeroFantom/MysticEgo. A notification queues discovery; it never specifies a trusted download or command.
4. Use **Check GitHub now** to catch up after configuring the webhook or after a missed delivery. Inspect and redeliver failed webhooks when diagnosis is needed. The periodic fallback can discover a missed publication.

The worker fetches the actual published release metadata and checks the exact candidate, asset size, SHA-256 and application health before installation. A GitHub read credential is still recommended for discovery/download. Panel metadata browsing has its own cache and quota cooldown, separate from automatic updater discovery.

No new public service ports are needed. Do not disable the infrastructure timer, remove automatic-attempt.json, or bypass package verification. For existing deployments, the new worker, service definition and web API must all be deployed before enabling the webhook.
