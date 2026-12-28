#!/usr/bin/env bash
# Execute just the updater's non-network IPC gate against the published backend.
set -euo pipefail
dll=$(realpath "${1:?expected published CloudDesk.dll}")
cd "$(dirname "$0")/../../tools/MysticEgo.CloudDesk"
bash -n update.sh
grep -Fq 'export MYSTICEGO_CHECK_PUBLIC_DNS=1' update.sh
block=$(sed -n '/^node - .*CloudDesk.dll.*<<.JS.$/,/^JS$/p' update.sh)
[[ "$block" == *"CloudDesk IPC smoke passed"* ]]
sed '1d;$d' <<< "$block" | MYSTICEGO_CHECK_PUBLIC_DNS=1 node - dotnet "$dll"
