#!/usr/bin/env bash
# Run the exact PR builds as an unprivileged foreground process on a dedicated lab host.
set -euo pipefail
umask 077
root=$(cd -- "$(dirname -- "$0")" && pwd)
case "${MYSTICEGO_PREVIEW_AUDIT_STATIONS:-0}" in
    0) audit_stations=false ;;
    1) audit_stations=true ;;
    *) echo 'MYSTICEGO_PREVIEW_AUDIT_STATIONS must be 0 or 1' >&2; exit 1 ;;
esac
origin=${1:?Usage: run.sh https://lab.example.org /absolute/private/state}
state=${2:?An absolute, private state directory is required}
[[ "$origin" =~ ^https://[A-Za-z0-9.-]+$ && "$state" == /* && ! -L "$state" && $(id -u) != 0 ]]
[[ "$(realpath -m -- "$state")" == "$state" ]]
mkdir -p -m 700 "$state"
[[ $(stat -c '%u:%a' "$state") == "$(id -u):700" ]]
exec 9<"$state"
flock -n 9 || { echo 'Preview already running with this state directory' >&2; exit 1; }

python3 -I "$root/bootstrap.py" check "$state"
tls=$(mktemp -d "$state/tls.XXXXXXXX")
auth_pid= orchestra_pid= seed_pid= ready_pid=
cleanup() {
    for pid in "$ready_pid" "$seed_pid" "$auth_pid" "$orchestra_pid"; do
        if [[ -n "$pid" ]]; then kill -TERM "$pid" 2>/dev/null || true; fi
    done
    wait || true
    rm -rf -- "$tls"
}
trap cleanup EXIT
trap 'exit 0' TERM INT

if [[ ! -e "$state/jwt.pem" ]]; then
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$tls/new-jwt.pem" 2>/dev/null
    mv -T "$tls/new-jwt.pem" "$state/jwt.pem"
fi
openssl pkey -in "$state/jwt.pem" -pubout -out "$tls/jwt.pub" 2>/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -subj '/CN=MysticEgo lab CA' -days 2 \
    -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
    -addext 'keyUsage=critical,keyCertSign,cRLSign' \
    -addext 'subjectKeyIdentifier=hash' \
    -keyout "$tls/ca.key" -out "$tls/ca.crt" 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=localhost' -keyout "$tls/auth.key" -out "$tls/auth.csr" 2>/dev/null
printf '%s\n' 'subjectAltName=IP:127.0.0.1,DNS:localhost' 'extendedKeyUsage=serverAuth' \
    'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' \
    'subjectKeyIdentifier=hash' 'authorityKeyIdentifier=keyid:always' > "$tls/ext"
openssl x509 -req -in "$tls/auth.csr" -CA "$tls/ca.crt" -CAkey "$tls/ca.key" -CAcreateserial \
    -days 2 -extfile "$tls/ext" -out "$tls/auth.crt" 2>/dev/null
# Keep the issuer private to this process tree. Fail before starting either service
# if a strict client cannot validate the generated chain and both loopback names.
openssl verify -x509_strict -purpose sslserver -CAfile "$tls/ca.crt" -verify_ip 127.0.0.1 "$tls/auth.crt" >/dev/null
openssl verify -x509_strict -purpose sslserver -CAfile "$tls/ca.crt" -verify_hostname localhost "$tls/auth.crt" >/dev/null
rm -f -- "$tls/ca.key"
cat /etc/ssl/certs/ca-certificates.crt "$tls/ca.crt" > "$tls/trust.pem"
if [[ ! -e "$state/node-id" ]]; then cat /proc/sys/kernel/random/uuid > "$state/node-id"; fi
# No inherited deployment credentials, proxy settings or extra listeners.
common=(env -i MYSTICEGO_PREVIEW_TIMEOUT="${MYSTICEGO_PREVIEW_TIMEOUT-120}" PATH=/usr/bin:/bin HOME="$state" LANG=C.UTF-8
    Authorization__Jwt__PublicKeyPath="$tls/jwt.pub" Authorization__Jwt__EnableKeyRing=true
    ASPNETCORE_ENVIRONMENT=Production AuditCloud__Enabled=false
    XDG_DATA_HOME="$state/xdg" XDG_CONFIG_HOME="$state/config")
if [[ -n ${DOTNET_ROOT:-} ]]; then common+=(DOTNET_ROOT="$DOTNET_ROOT"); fi
mkdir -p "$state/auth" "$state/orchestra"
auth() {
    cd "$state/auth"
    local command=("$root/auth/Api.Auth")
    if [[ $1 == seed ]]; then
        command=(python3 -I "$root/bootstrap.py" seed "$state" "$tls/ca.crt" "$root/auth/Api.Auth")
    fi
    exec "${common[@]}" \
        Authorization__EnableLiveDeviceValidation=true ASPNETCORE_CONTENTROOT="$root/auth" \
        Urls__Http='https://127.0.0.1:5443' \
        Kestrel__Certificates__Default__Path="$tls/auth.crt" Kestrel__Certificates__Default__KeyPath="$tls/auth.key" \
        Authorization__Jwt__PrivateKeyPath="$state/jwt.pem" Authorization__ConnectionString="Data Source=$state/auth/node.db" \
        AuditRegistration__Terms__Version=synthetic-preview-v1 AuditRegistration__Privacy__Version=synthetic-preview-v1 \
        AuditRegistration__Terms__Url="$origin/preview-terms.txt" AuditRegistration__Privacy__Url="$origin/preview-privacy.txt" \
        "${command[@]}"
}
if [[ ! -e "$state/orchestra-identity.json" ]]; then
    auth seed &
    seed_pid=$!
    wait "$seed_pid"
    seed_pid=
fi
auth start &
auth_pid=$!
(
    cd "$state/orchestra"
    exec "${common[@]}" \
        Node__RequireLiveDeviceValidation=true Managed__RequireLiveDeviceValidation=true \
        Avatar__BundledDirectory="$root/orchestra/wwwroot/bundled" \
        ASPNETCORE_CONTENTROOT="$root/orchestra" ASPNETCORE_WEBROOT="$root/orchestra/wwwroot" \
        ASPNETCORE_URLS='http://127.0.0.1:5500' Node__AuthUrl='https://127.0.0.1:5443' \
        Node__RequireLiveAccountSession=true Node__NodeId="$(cat "$state/node-id")" \
        Preview__AuditStations="$audit_stations" \
        Node__BrowserAuthUrl="$origin" Node__PublicUrl="$origin" BrowserSession__Origin="$origin" \
        Node__DataPath="$state/orchestra/node.db" Managed__AuditWebRoot="$root/audit-web" \
        Soul__StoragePath="$state/orchestra/souls" Avatar__StoragePath="$state/orchestra/avatar-data" \
        WorldAI__StoragePath="$state/orchestra/world-ai-data" \
        SSL_CERT_FILE="$tls/trust.pem" AgentUpdates__Enabled=false \
        python3 -I "$root/bootstrap.py" orchestra "$state" "$tls/ca.crt" "$root/orchestra/Api.Orchestra"
) &
orchestra_pid=$!
python3 -I "$root/bootstrap.py" ready "$state" &
ready_pid=$!
wait -n -p finished "$ready_pid" "$auth_pid" "$orchestra_pid"
[[ $finished == "$ready_pid" ]]
ready_pid=
# Any unexpected exit is a service failure. The EXIT trap stops its sibling.
wait -n "$auth_pid" "$orchestra_pid"
exit 1
