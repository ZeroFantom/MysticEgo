#!/usr/bin/env bash
# Run the exact PR builds as an unprivileged foreground process on a dedicated lab host.
set -euo pipefail
umask 077
root=$(cd -- "$(dirname -- "$0")" && pwd)
origin=${1:?Usage: run.sh https://lab.example.org /absolute/private/state}
state=${2:?An absolute, private state directory is required}
[[ "$origin" =~ ^https://[A-Za-z0-9.-]+$ && "$state" == /* && ! -L "$state" && $(id -u) != 0 ]]
mkdir -p -m 700 "$state"
[[ $(stat -c '%u:%a' "$state") == "$(id -u):700" ]]
exec 9>"$state/instance.lock"
flock -n 9 || { echo 'Preview already running with this state directory' >&2; exit 1; }

tls=$(mktemp -d "$state/tls.XXXXXXXX")
auth_pid= orchestra_pid=
cleanup() {
    for pid in "$auth_pid" "$orchestra_pid"; do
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
export Authorization__Jwt__PublicKeyPath="$tls/jwt.pub" Authorization__Jwt__EnableKeyRing=true
export ASPNETCORE_ENVIRONMENT=Production
# The disposable preview must never initiate payments, even when run on a configured host.
export AuditCloud__Enabled=false
export XDG_DATA_HOME="$state/xdg" XDG_CONFIG_HOME="$state/config"
# Services resolve relative data/log paths under state. Each process gets only its own settings.
mkdir -p "$state/auth" "$state/orchestra"
(
    cd "$state/auth"
    unset Node__IdentityId Node__IdentitySecret
    export Authorization__EnableLiveDeviceValidation=true
    export ASPNETCORE_CONTENTROOT="$root/auth"
    export Urls__Http='https://127.0.0.1:5443'
    export Kestrel__Certificates__Default__Path="$tls/auth.crt" Kestrel__Certificates__Default__KeyPath="$tls/auth.key"
    export Authorization__Jwt__PrivateKeyPath="$state/jwt.pem" Authorization__ConnectionString="Data Source=$state/auth/node.db"
    export AuditRegistration__Terms__Version=synthetic-preview-v1 AuditRegistration__Privacy__Version=synthetic-preview-v1
    export AuditRegistration__Terms__Url="$origin/preview-terms.txt" AuditRegistration__Privacy__Url="$origin/preview-privacy.txt"
    exec "$root/auth/Api.Auth"
) &
auth_pid=$!
(
    cd "$state/orchestra"
    unset Authorization__Bootstrap__Password
    export Node__RequireLiveDeviceValidation=true Managed__RequireLiveDeviceValidation=true
    export ASPNETCORE_CONTENTROOT="$root/orchestra" ASPNETCORE_WEBROOT="$root/orchestra/wwwroot"
    export ASPNETCORE_URLS='http://127.0.0.1:5500' Node__AuthUrl='https://127.0.0.1:5443'
    export Node__RequireLiveAccountSession=true Node__NodeId="$(cat "$state/node-id")"
    export Node__BrowserAuthUrl="$origin" Node__PublicUrl="$origin" BrowserSession__Origin="$origin"
    export Node__DataPath="$state/orchestra/node.db" Managed__AuditWebRoot="$root/audit-web"
    export SSL_CERT_FILE="$tls/trust.pem" AgentUpdates__Enabled=false
    exec "$root/orchestra/Api.Orchestra"
) &
orchestra_pid=$!
# Any unexpected exit is a service failure. The EXIT trap stops its sibling.
wait -n "$auth_pid" "$orchestra_pid"
exit 1
