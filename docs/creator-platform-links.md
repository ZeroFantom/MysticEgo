# Creator account linking — Twitch, YouTube and Discord

This increment extends the existing protected ExternalAccounts flow, not the login/session issuance path. Existing MysticEgo account, current password, active session, HTTPS same-origin browser binding, one-use state, PKCE, provider proof, explicit final confirmation and unlink/audit are reused. No automatic account creation, role grant or account merge. Provider tokens are used during the callback and not persisted. Provider links are currently local to the configured Auth; future federation identity migration must preserve them.

| Provider | Scope | Verified identity |
| --- | --- | --- |
| Twitch | openid | user_id and client_id from token validation; unexpired, restricted scope |
| YouTube | youtube.readonly | exactly one channel returned by channels.list with mine=true; ambiguous/missing channels rejected |
| Discord | identify | ID from /users/@me; no email, friend list or private messages |

The UI exposes each in Account Security / Connected accounts. The existing protected HTTPS web flow is required; AuditDesktop may use that web portal. Discord username/avatar are not persisted yet; further import of optional profile fields needs consent and data minimization. No Discord user token/self-bot or access to private call audio.

## Operator setup

Register separate confidential apps at https://dev.twitch.tv/console/apps, https://console.cloud.google.com/ (enable YouTube Data API v3; OAuth consent and verification as needed), https://discord.com/developers/applications. Set the exact HTTPS callback on the Auth public origin: /api/auth/external/twitch/callback, /youtube/callback, /discord/callback (all prefixed by /api/auth/external). Configure ExternalIdentity__Twitch__Enabled, __ClientId, __ClientSecret, __RedirectUri; same for Youtube and Discord. Configure ExternalIdentity__ManagementOrigin explicitly. Do not commit client secrets. Keep all flags disabled until real consent/callback and unlink checks pass. Existing reverse proxy must route /api/auth/external/* to Auth; no arbitrary callback origin. AuditDesktop's external browser handoff is a separate integration task.

## Streaming permissions — separate from identity

Twitch streaming requires an encoder (OBS, RTMPS) and broadcaster key. Twitch Get Stream Key scope channel:read:stream_key is NOT requested by linking. YouTube liveBroadcasts.insert, liveStreams.insert, bind and transition require broader authorized permissions such as youtube.force-ssl, and channel eligibility. Do not enable automatically, never persist stream keys in a user profile or logs. Next phase: dedicated encrypted grant store, revocation and refresh, per-destination explicit approval, broadcaster ownership and provider status verification, OBS/RTMPS egress, no automatic public broadcast from login. OBS with user-authorized Twitch/YouTube accounts or Restream is the interim publishing path.

Official: https://dev.twitch.tv/docs/authentication/validate-tokens/ ; https://dev.twitch.tv/docs/video-broadcast/ ; https://developers.google.com/youtube/data/reference/rest/v3/channels/list ; https://developers.google.com/youtube/data/live/authentication ; https://discord.com/developers/docs/topics/oauth2 . Smoke fixtures do not establish real OAuth availability. No accounts actually linked, no external calls/stream started by this PR.
