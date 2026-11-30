# MysticEgo local media node

Optional independent local MediaMTX deployment (Linux, Docker Compose v2 and OpenSSL). Not yet provisioned automatically by CloudDesk or Orchestra. Run `bash deploy/media/start-local.sh`. It generates separate random publisher/viewer credentials once and starts the pinned MediaMTX container. All exposed ports bind to loopback; no public ingress is created. Do not commit state or display its credentials on stream.

For OBS choose Custom streaming service, use `rtmp://127.0.0.1:1935/live` with publisher authentication, and the exact configured path live (depending on OBS version use server `rtmp://127.0.0.1:1935` and stream key `live` with authentication enabled). Open HLS at `http://127.0.0.1:8888/live/` or WebRTC at `http://127.0.0.1:8889/live/` with viewer credentials. Codec compatibility depends on the encoder/browser; start with H.264/AAC for HLS. Verify actual publishing and viewing before use. Stop with `docker compose -f deploy/media/compose.yaml down`. Credentials persist until deliberately rotated; the script does not silently reset them.

This is a one-publisher lab, not a public federation streaming endpoint. No anonymous access, no recording, no control API. For production add HTTPS/RTMPS, scoped per-user/stream short-lived authorization, quotas, firewall rules, origin checks, TURN where needed, abuse controls and bandwidth monitoring. Do not expose the lab ports directly. Actual cost of self-hosting depends on bandwidth and compute; software is free, infrastructure is not.

Future group communication: self-hosted LiveKit SFU plus coturn/TURN, short-lived room tokens issued by MysticEgo Auth after participant authorization, explicit camera/microphone consent, no default recording. Keep media credentials separate from OAuth identity links; a studio cannot mint another studio's global account. Cross-studio service admission and revocation must be verified before routing user media.

References: https://mediamtx.org/docs/references/configuration-file ; https://mediamtx.org/docs/kickoff/install ; https://docs.livekit.io/transport/self-hosting/
