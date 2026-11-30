#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
command -v docker >/dev/null
command -v openssl >/dev/null
docker compose version >/dev/null
mkdir -p state
chmod 700 state
if [[ ! -e state/mediamtx.yml ]]; then
  publisher="$(openssl rand -hex 24)"
  viewer="$(openssl rand -hex 24)"
  tmp="$(mktemp state/config.XXXXXX)"
  trap 'rm -f "$tmp"' EXIT
  cat > "$tmp" <<EOF
logLevel: warn
api: no
metrics: no
pprof: no
playback: no
rtsp: no
rtmp: yes
hls: yes
webrtc: yes
webrtcAdditionalHosts: [127.0.0.1]
srt: no
authMethod: internal
authInternalUsers:
  - user: publisher
    pass: $publisher
    ips: []
    permissions:
      - action: publish
        path: live
  - user: viewer
    pass: $viewer
    ips: []
    permissions:
      - action: read
        path: live
paths:
  live:
    source: publisher
    record: no
EOF
  ln "$tmp" state/mediamtx.yml
  rm -f "$tmp"
  trap - EXIT
fi
docker compose config --quiet
docker compose up -d
printf '%s\n' 'Local MediaMTX started. Credentials are in state/mediamtx.yml (private).'
printf '%s\n' 'OBS: rtmp://127.0.0.1:1935/live ; custom service, publisher credentials.'
printf '%s\n' 'HLS: http://127.0.0.1:8888/live/ ; WebRTC: http://127.0.0.1:8889/live/'
