#!/usr/bin/env bash
# #318: a bounded, real PostgreSQL handoff rehearsal on a disposable GitHub runner.
# Never run against an existing panel, a developer's database, or a production VPS.
set -euo pipefail
umask 077
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || {
    echo 'Only a disposable GitHub-hosted runner is allowed.' >&2; exit 1;
}
method="${1:-}"
[[ "$method" == postgres || "$method" == postgres-native ]] || exit 2
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
root=/opt/mysticego-infrastructure/postgres
staging=/etc/mysticego/database-staging/orchestra-postgres.connection
for existing in /opt/mysticego-infrastructure /etc/mysticego /var/lib/mysticego; do
    if sudo test -e "$existing"; then echo 'Existing MysticEgo installation; refusing rehearsal.' >&2; exit 1; fi
done
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
cp ops/infrastructure/{install.py,install.sh} "$stage/"
printf '{"component":"%s","bind":"127.0.0.1","cidr":"127.0.0.1/32"}\n' "$method" > "$stage/provision.json"
printf '{"component":"prepare-postgres","role":"orchestra","bind":"127.0.0.1"}\n' > "$stage/prepare.json"
install_step() {
    cp "$stage/$1.json" "$stage/request.json"
    sudo bash "$stage/install.sh"
}

install_step provision
install_step prepare
connection=$(sudo cat "$staging")
password=$(sudo python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["orchestra"])' "$root/credentials.json")
echo "::add-mask::$password"
echo "::add-mask::$connection"
admin_query() {
    if [[ "$method" == postgres ]]; then
        sudo docker compose -f "$root/compose.json" exec -T --user postgres db psql -X -p 55432 -d postgres -At -v ON_ERROR_STOP=1 -c "$1"
    else
        sudo runuser -u postgres -- psql -X -h /var/run/postgresql -p 55432 -d postgres -At -v ON_ERROR_STOP=1 -c "$1"
    fi
}
data_query() {
    PGPASSWORD="$password" PGSSLMODE=disable PGCONNECT_TIMEOUT=5 psql -X -h 127.0.0.1 -p 55432 -U mysticego_orchestra -d mysticego_orchestra -At -v ON_ERROR_STOP=1 -c "$1"
}
snapshot() {
    local prefix="$1" table
    sudo sha256sum "$root/credentials.json" "$root/method" "$root/network.json" "$staging" > "$stage/$prefix.config"
    admin_query "SELECT 'role',rolname,oid::text,rolcanlogin::text FROM pg_roles WHERE left(rolname,10)='mysticego_' ORDER BY rolname" > "$stage/$prefix.catalog"
    admin_query "SELECT 'database',datname,oid::text,datdba::text FROM pg_database WHERE left(datname,10)='mysticego_' ORDER BY datname" >> "$stage/$prefix.catalog"
    [[ "$(wc -l < "$stage/$prefix.catalog")" -eq 14 ]]
    data_query "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename" > "$stage/$prefix.tables"
    grep -Fxq action_journal "$stage/$prefix.tables"
    grep -Fxq __entity_schemas "$stage/$prefix.tables"
    grep -Eq '^entity_[0-9a-f]{24}$' "$stage/$prefix.tables"
    : > "$stage/$prefix.rows"
    while IFS= read -r table; do
        [[ "$table" == action_journal || "$table" == __entity_schemas || "$table" =~ ^entity_[0-9a-f]{24}$ ]] || {
            echo 'Unexpected table in synthetic migration.' >&2; exit 1;
        }
        printf '%s\n' "$table" >> "$stage/$prefix.rows"
        data_query "SELECT to_jsonb(t)::text FROM public.\"$table\" AS t ORDER BY to_jsonb(t)::text" >> "$stage/$prefix.rows"
    done < "$stage/$prefix.tables"
    [[ "$(data_query 'SELECT count(*) FROM action_journal')" -ge 2 ]]
}

# Existing fixture creates/migrates synthetic SQLite data, verifies rollback, audit
# and reopening the restored copy, and exits before any Orchestra process starts.
MYSTICEGO_TEST_POSTGRES="$connection" dotnet run --project tests/RelationalStorageSmoke/RelationalStorageSmoke.csproj -c Release
snapshot before

# Simulate a later invocation after that stage was interrupted: same provision
# request, same PostgreSQL installation, no reset, deletion, or schema overwrite.
install_step provision
# Fresh-node staging must remain fail-closed for a populated database.
if install_step prepare > "$stage/rejected.log" 2>&1; then
    echo 'Populated database was wrongly accepted as empty.' >&2; exit 1
fi
grep -Fq 'В базе уже есть таблицы.' "$stage/rejected.log"
snapshot after
for part in config catalog tables rows; do
    if ! cmp -s "$stage/before.$part" "$stage/after.$part"; then
        echo "Reprovision changed $part; refusing acceptance." >&2; exit 1
    fi
done
echo 'PostgreSQL resume: credentials, 7 roles, 7 database identities, staged connection, migrated rows and audit preserved. Populated target rejected.'
