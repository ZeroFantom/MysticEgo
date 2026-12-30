#!/usr/bin/env bash
# #318: exercise only the read-only postcondition functions, no actual install,
# curl, privileged host, systemctl, DNS, credentials or provider call.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
script="$root/tools/MysticEgo.CloudDesk/profiles/orchestra-r3.sh"
# Do not source the installation script itself: that is an actual installer.
sed -n -e '/^health() {/,/^}/p' -e '/^auth_health(){/,/^}/p' -e '/^verify_install_postconditions(){/,/^}/p' "$script" > "$fixture/verifier.sh"
bash -n "$fixture/verifier.sh"
source "$fixture/verifier.sh"
node=22222222-2222-4222-8222-222222222222
other=11111111-1111-4111-8111-111111111111
domain=orchestra.example.invalid
state="$fixture/state"
mkdir -p "$state/orchestra"
printf '%s\n' "$node" > "$state/center-id.txt"
# curl/systemctl are fake scoped shell functions. No external executable used.
curl(){
  case "${*: -1}" in
  http://127.0.0.1:5400/health)
    [[ ${auth_unavailable:-0} == 0 ]] || return 7
    printf '{"status":"%s","service":"%s"}' "${auth_status:-ok}" "${auth_service:-MysticEgo.Authorization.Service}";;
  http://127.0.0.1:5500/health/live)
    printf '{"status":"alive","kind":"orchestra","node":"%s"}' "${local_id:-$node}";;
  "https://$domain/health/live")
    [[ ${tls_unavailable:-0} == 0 ]] || return 60
    printf '{"status":"alive","kind":"orchestra","node":"%s"}' "${https_id:-$node}"
    [[ ${tls_partial_failure:-0} == 0 ]];;
  *) printf 'unexpected URL in fixture\n' >&2; return 2;;
  esac
}
systemctl(){ [[ $# == 3 && $1 == is-active && $2 == --quiet && $3 != "${failed_service:-none}" ]]; }
check(){ verify_install_postconditions "$node" "$state" "$1" "$domain"; }
reject(){
  local label=$1; shift
  local log
  if log=$("$@" 2>&1); then echo "Unexpected success: $label" >&2; exit 1; fi
  grep -Fq "$label" <<< "$log"
  ! grep -Fq 'DO_NOT_PRINT_FIXTURE' <<< "$log"
}
printf fixture > "$state/auth.db"
printf fixture > "$state/orchestra/node.db"
check sqlite
wrong_auth(){ local auth_unavailable=1; check sqlite; }
reject 'Auth health' wrong_auth
wrong_auth_status(){ local auth_status=unhealthy; check sqlite; }
wrong_auth_service(){ local auth_service=Other; check sqlite; }
reject 'Auth health' wrong_auth_status
reject 'Auth health' wrong_auth_service
wrong_local(){ local local_id=$other; check sqlite; }
wrong_tls(){ local https_id=$other; check sqlite; }
no_tls(){ local tls_unavailable=1; check sqlite; }
reject 'Orchestra identity' wrong_local
reject 'Orchestra identity' wrong_tls
reject 'Orchestra identity' no_tls
partial_tls(){ local tls_partial_failure=1; check sqlite; }
reject 'Orchestra identity' partial_tls
printf '%s\n' "$other" > "$state/center-id.txt"
reject 'persisted center identity' check sqlite
printf '%s\n' "$node" > "$state/center-id.txt"
no_caddy(){ local failed_service=caddy.service; check sqlite; }
no_orchestra(){ local failed_service=mysticego-orchestra.service; check sqlite; }
reject 'Caddy service' no_caddy
reject 'Orchestra service' no_orchestra
rm "$state/auth.db"
reject 'SQLite storage' check sqlite
printf fixture > "$state/auth.db"
printf 'PostgreSQL\n' > "$state/auth-postgres-configured"
reject 'SQLite storage' check sqlite
rm "$state/auth.db" "$state/orchestra/node.db"
printf 'PostgreSQL\n' > "$state/orchestra/node.db.postgres-configured"
# Synthetic opaque credentials: verifier must not print or parse contents.
printf 'DO_NOT_PRINT_FIXTURE' > "$state/auth-postgres.connection"
printf 'DO_NOT_PRINT_FIXTURE' > "$state/orchestra-postgres.connection"
for selected in postgres-native postgres-docker postgres-prepared; do
  check "$selected"
done
rm "$state/orchestra-postgres.connection"
reject 'PostgreSQL configuration' check postgres-prepared
printf 'DO_NOT_PRINT_FIXTURE' > "$state/orchestra-postgres.connection"
printf 'SQLite\n' > "$state/orchestra/node.db.postgres-configured"
reject 'PostgreSQL configuration' check postgres-docker
printf 'PostgreSQL\n' > "$state/orchestra/node.db.postgres-configured"
printf fixture > "$state/orchestra/node.db"
reject 'SQLite fallback' check postgres-native
rm "$state/orchestra/node.db"
printf fixture > "$state/auth.db-wal"
reject 'SQLite fallback' check postgres-prepared
rm "$state/auth.db-wal"
# Confirmation must be repeated after maintenance; simulate a previously healthy
# state becoming unavailable without altering its saved provider files.
check postgres-native
wrong_auth_after_maintenance(){ local auth_unavailable=1; check postgres-native; }
reject 'Auth health' wrong_auth_after_maintenance
log=$(check postgres-native)
! grep -Fq 'DO_NOT_PRINT_FIXTURE' <<< "$log"
# Prove the real installer calls the same verifier on both sides of maintenance.
mapfile -t checks < <(grep -n '^verify_install_postconditions "\$node" /var/lib/mysticego "\$database" "\$domain"$' "$script" | cut -d: -f1)
[[ ${#checks[@]} == 2 ]]
maintenance=$(grep -n "^echo 'CLOUDDESK_STEP:maintenance'" "$script" | cut -d: -f1)
complete=$(grep -n "^echo 'CLOUDDESK_STEP:complete'" "$script" | cut -d: -f1)
(( checks[0] < maintenance && maintenance < checks[1] && checks[1] < complete ))
echo 'PASS fresh install postconditions: SQLite, prepared/native/Docker PostgreSQL, Auth, identity, TLS, systemd, provider fallback and final recheck'
