#!/bin/sh
set -eu
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$dir/../.." && pwd)
electron=${ELECTRON_BINARY:-"$root/desktop/node_modules/electron/dist/electron"}
test -x "$electron" && test -s "$root/desktop/dist/index.html"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -m 700 "$scratch/runtime"
# Public three-vrm example, checksum pinned. An optional local copy avoids the download.
if [ -n "${MYSTIC_TEST_SAMPLE:-}" ]; then
    cp "$MYSTIC_TEST_SAMPLE" "$scratch/sample.vrm"
else
    curl -fsSL --max-time 60 'https://raw.githubusercontent.com/pixiv/three-vrm/v3.4.5/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm' -o "$scratch/sample.vrm"
fi
(cd "$scratch" && echo '12c2b97e95e700783a6a550dc0eee2d7880aeedccef9ae67bc4c5a2f0f2631a2  sample.vrm' | sha256sum -c -)
unset MYSTICEGO_AVATAR_HANDOFF MYSTICEGO_DESKTOP_DEV_URL
export MYSTIC_TEST_SCRATCH="$scratch" XDG_RUNTIME_DIR="$scratch/runtime" XDG_CONFIG_HOME="$scratch/config" XDG_CACHE_HOME="$scratch/cache"
export XDG_SESSION_TYPE=x11 XDG_CURRENT_DESKTOP=KDE
dbus-run-session -- xvfb-run -a -f "$scratch/Xauthority" -s '-screen 0 1100x800x24 -nolisten tcp' sh -ec '
  case ${MYSTIC_TEST_WM:-openbox} in
    openbox) openbox >"$MYSTIC_TEST_SCRATCH/wm.log" 2>&1 & ;;
    kwin_x11) KWIN_COMPOSE=N kwin_x11 >"$MYSTIC_TEST_SCRATCH/wm.log" 2>&1 & ;;
    *) echo "Select openbox or kwin_x11" >&2; exit 2 ;;
  esac
  wm=$!
  trap "kill $wm 2>/dev/null || true" EXIT
  for n in $(seq 1 60); do
    kill -0 "$wm" 2>/dev/null || { cat "$MYSTIC_TEST_SCRATCH/wm.log" >&2; exit 1; }
    if xprop -root _NET_SUPPORTING_WM_CHECK 2>/dev/null | grep -q "0x"; then break; fi
    sleep .1
  done
  xprop -root _NET_SUPPORTING_WM_CHECK | grep -q "0x" || { echo "WM did not start" >&2; exit 1; }
  timeout -k 2 90 "$1" --force-device-scale-factor="${MYSTIC_TEST_SCALE:-1}" --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader "$2"
' smoke "$electron" "$dir/companion-input.cjs"
