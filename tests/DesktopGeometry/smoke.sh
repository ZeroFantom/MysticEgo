#!/bin/sh
set -eu
# Create a private display and bus. Never put the test window on the user's desktop.
test_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -m 700 "$scratch/run"
XDG_RUNTIME_DIR="$scratch/run" XDG_CONFIG_HOME="$scratch/config" XDG_CACHE_HOME="$scratch/cache" \
    dbus-run-session -- xvfb-run -a -s '-screen 0 1100x800x24 -nolisten tcp' \
    /usr/bin/python3 -I "$test_dir/smoke.py"
