#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
command -v docker >/dev/null
command -v openssl >/dev/null
command -v curl >/dev/null
command -v tar >/dev/null
docker compose version >/dev/null
if [[ -L state || -L state/mediamtx.yml ]]; then
  printf '%s\n' 'Refusing symlinked lab state.' >&2
  exit 1
fi
mkdir -p state
chmod 700 state
if [[ ! -e state/mediamtx.yml ]]; then
  publisher="$(openssl rand -hex 24)"
  viewer="$(openssl rand -hex 24)"
  input="rtsp: no
rtmp: yes"
  archive_hls=""
  archive_reader=""
  if [[ "${MYSTICEGO_ARCHIVE_PROFILE:-0}" == 1 ]]; then
    input="rtsp: yes
rtspTransports: [tcp]
rtmp: no"
    archive_hls=$'hlsVariant: mpegts\nhlsSegmentMaxSize: 4M\nhlsAlwaysRemux: true'
    archive_reader="  - user: recorder
    pass: $(openssl rand -hex 24)
    ips: []
    permissions:
      - action: read
        path: live"
  fi
  tmp="$(mktemp state/config.XXXXXX)"
  trap 'rm -f "$tmp"' EXIT
  cat > "$tmp" <<EOF
logLevel: warn
api: no
metrics: no
pprof: no
playback: no
moq: no
$input
hls: yes
$archive_hls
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
$archive_reader
paths:
  live:
    source: publisher
    overridePublisher: no
    record: no
EOF
  ln "$tmp" state/mediamtx.yml
  rm -f "$tmp"
  trap - EXIT
fi
if [[ "${MYSTICEGO_ARCHIVE_PROFILE:-0}" == 1 ]] && ! grep -q '^  - user: recorder$' state/mediamtx.yml; then
  printf '%s\n' 'Existing profile left intact. Enable recorder in a separate lab directory (see README).' >&2
  exit 1
fi
if [[ -L state/mediamtx.yml || ! -f state/mediamtx.yml ]]; then
  printf '%s\n' 'Expected a private regular configuration file.' >&2
  exit 1
fi
export MYSTICEGO_INPUT_PORT=1935
if grep -q '^rtsp: yes$' state/mediamtx.yml; then
  export MYSTICEGO_INPUT_PORT=8554
fi
docker compose config --quiet
if [[ -n "$(docker compose ps -q mediamtx)" ]]; then
  printf '%s\n' 'MediaMTX already exists. Stop the lab before changing its profile.' >&2
  exit 1
fi
# A rootless daemon may map a host bind mount to a different UID. Keep 0600
# on the host and in the volume. The temporary writer is never started.
docker compose create --force-recreate mediamtx
cid=$(docker compose ps --all -q mediamtx)
volume=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/private"}}{{.Name}}{{end}}{{end}}' "$cid")
image=$(docker inspect -f '{{.Image}}' "$cid")
[[ -n "$volume" ]]
writer=$(docker create --network none --mount "type=volume,source=$volume,target=/private" "$image")
trap 'docker container rm "$writer" >/dev/null' EXIT
tar --owner=0 --group=0 --mode=0600 -C state -cf - mediamtx.yml | docker cp - "$writer:/private/"
docker container rm "$writer" >/dev/null
trap - EXIT
docker compose start mediamtx
ready=false
for attempt in {1..15}; do
  code=$(curl -q --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 2 \
    'http://127.0.0.1:8888/live/index.m3u8?cookieCheck=1' || true)
  if [[ "$code" == 401 && "$(docker inspect -f '{{.State.Status}}' "$cid")" == running ]]; then
    ready=true
    break
  fi
  sleep 0.3
done
if [[ "$ready" != true ]]; then
  docker compose stop mediamtx
  printf '%s\n' 'MediaMTX not ready or anonymous access not denied. Lab stopped.' >&2
  exit 1
fi
printf '%s\n' 'Local MediaMTX ready. Credentials are in state/mediamtx.yml (private).'
if [[ "$MYSTICEGO_INPUT_PORT" == 8554 ]]; then
  printf '%s\n' 'Archive profile: RTSP/TCP 127.0.0.1:8554/live, H.264 + AAC. Recording is off.'
else
  printf '%s\n' 'RTMP lab only. Built-in OBS authentication is not supported on this version.'
fi
printf '%s\n' 'HLS: http://127.0.0.1:8888/live/ ; WebRTC: http://127.0.0.1:8889/live/'
