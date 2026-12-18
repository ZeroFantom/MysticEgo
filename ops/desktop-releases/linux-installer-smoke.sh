#!/usr/bin/env bash
# Test the production RUN template and desktop launchers in an isolated profile.
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
root=$(cd "$here/../.." && pwd -P)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export HOME="$work/home" XDG_CONFIG_HOME="$work/config" XDG_CACHE_HOME="$work/cache"
# Field codes, reserved characters and spaces must survive desktop entry parsing.
export XDG_DATA_HOME="$work/"'Тестовые данные "%f %u" $HOME `abc` \ = x'
mkdir -p "$HOME" "$XDG_DATA_HOME" "$work/bin"
unset WAYLAND_DISPLAY
export PATH="$work/bin:$PATH" DISPLAY=:fixture
printf '#!/bin/sh\nprintf "%%s\\n" "$@" > "$HOME/dialog"\n' >"$work/bin/kdialog"
chmod 755 "$work/bin/kdialog"
export XDG_CURRENT_DESKTOP=KDE TEST_DESKTOP="$HOME/Рабочий стол"
cat > "$work/bin/xdg-user-dir" <<'STUB'
#!/bin/sh
[ "$1" = DESKTOP ] || exit 1
echo "$TEST_DESKTOP"
STUB
chmod 755 "$work/bin/xdg-user-dir"
apps="$XDG_DATA_HOME/applications"
payload="$work/payload"
mkdir -p "$payload"/{runtime/{electron-linux,app/bin},desktop/{station,local,control},tools/MysticEgo.CloudDesk/{out,dist,desktop}}
touch "$payload"/{LICENSE,runtime/linux-x64.tar.gz,runtime/app/bin/MysticEgo.Installer.dll,desktop/{station,local,control}/main.mjs}
touch "$payload/tools/MysticEgo.CloudDesk"/{out/CloudDesk.dll,dist/index.html}
cp "$root"/{agent-desktop,audit-desktop,local-desktop} "$payload/"
cp "$root/desktop/launch-linux.sh" "$root/desktop/electron-sandbox.sh" "$payload/desktop/"
cp "$root"/desktop/station/{audit,agent}-icon.png "$payload/desktop/station/"
cp "$root/desktop/local/local-icon.png" "$payload/desktop/local/"
cp "$root/tools/MysticEgo.CloudDesk/desktop/icon.png" "$payload/tools/MysticEgo.CloudDesk/desktop/"
# Stop before running Electron or accessing any real profile.
cat >"$payload/runtime/electron-linux/electron" <<'STUB'
#!/bin/sh
set -eu
case "${1:-}" in
  --version)
    if [ -f "$HOME/blocked" ]; then echo 'The SUID sandbox helper binary was found, but is not configured correctly.' >&2; exit 1; fi
    echo v38.8.6
    exit 0;;
  --ozone-platform=*) echo "$1" > "$HOME/platform"; shift;;
  CloudDesk) ;;
  *) exit 5;;
esac
printf '%s\n' "$@" > "$HOME/result.tmp"
mv "$HOME/result.tmp" "$HOME/result"
STUB
chmod 755 "$payload/runtime/electron-linux/electron"
printf '38.8.6' > "$payload/runtime/electron-linux/version"
mkdir -p "$work/runtime"
cat > "$work/runtime/dotnet" <<'STUB'
#!/bin/sh
if [ "$1" = --list-runtimes ]; then
  echo 'Microsoft.NETCore.App 10.0.13 [bundle]'
else
  printf '%s\n' "$@" > "$HOME/headless"
fi
STUB
chmod 755 "$work/runtime/dotnet"
tar -czf "$payload/runtime/linux-x64.tar.gz" -C "$work/runtime" .
printf 'exec ./runtime/electron-linux/electron CloudDesk\n' > "$payload/tools/MysticEgo.CloudDesk/run.sh"

make_installer(){
  local version=$1 launcher digest
  case "$product" in
    CloudDesk) launcher='bash tools/MysticEgo.CloudDesk/run.sh';;
    AuditDesktop) launcher='./audit-desktop';;
    AgentDesktop) launcher='./agent-desktop';;
    LocalDesktop) launcher='./local-desktop';;
  esac
  printf '#!/bin/sh\nset -eu\ncd -- "$(dirname -- "$0")"\nexec %s\n' "$launcher" > "$payload/launch.sh"
  chmod 755 "$payload/launch.sh"
  tar -czf "$work/payload.tar.gz" -C "$payload" .
  digest=$(sha256sum < "$work/payload.tar.gz")
  sed -e "s/@PRODUCT@/$product/g" -e "s/@VERSION@/$version/g" -e "s/@DIGEST@/${digest%% *}/g" "$here/linux-installer.sh" > "$installer"
  cat "$work/payload.tar.gz" >> "$installer"
  chmod 644 "$installer"
}

launch_from_menu(){
  local expected=$1 menu=${2:-$menu}
  if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$menu"; fi
  if command -v gio >/dev/null; then
    rm -f -- "$HOME/result"
    gio launch "$menu"
    for _ in {1..100}; do [[ ! -f $HOME/result ]] || break; sleep .03; done
    [[ $(cat "$HOME/result") == "$expected" ]]
  fi
}

for product in CloudDesk LocalDesktop AuditDesktop AgentDesktop; do
  installer="$work/MysticEgo-$product-linux-x64.run"
  menu="$apps/org.mysticego.$product.desktop"
  shortcut="$TEST_DESKTOP/${menu##*/}"
  parent="$XDG_DATA_HOME/mysticego/apps/$product"
  target="$parent/v0.0.1-test"
  make_installer v0.0.1-test
  test ! -x "$installer"
  bash "$installer" --check
  test ! -e "$menu"
  test ! -e "$shortcut"
  if (( EUID == 0 )); then continue; fi
  rm -f -- "$HOME/result"
  bash "$installer" --install-only
  test ! -e "$HOME/result"
  test -x "$target/launch.sh"
  if [[ $product != CloudDesk ]]; then
    cmp "$target/runtime/linux-x64/dotnet" "$work/runtime/dotnet"
    [[ -s $target/runtime/linux-x64/.runtime.sha256 ]]
  fi
  test ! -e "$XDG_CONFIG_HOME/autostart"
  grep -Fxq "X-MysticEgo-Product=$product" "$menu"
  case "$product" in
    CloudDesk) expected=CloudDesk;;
    AuditDesktop) expected="$target/desktop/station";;
    AgentDesktop) expected="$target/desktop/station"$'\n--agent-desktop';;
    LocalDesktop) expected="$target/desktop/local"; grep -Fxq 'Name=MysticEgo Local' "$menu";;
  esac
  launch_from_menu "$expected"
  test -x "$shortcut"
  cmp "$menu" "$shortcut"
  launch_from_menu "$expected" "$shortcut"
  rm -f -- "$HOME/result"
  bash "$installer"
  [[ $(cat "$HOME/result") == "$expected" ]]
done

printf 'tampered' >> "$installer"
if bash "$installer" --check 2>"$work/error"; then
  echo 'ERROR: corrupted payload accepted' >&2
  exit 1
fi
grep -Fq 'Installer integrity check failed' "$work/error"
if (( EUID != 0 )); then
  # AgentDesktop was installed last. Verify a failed replacement cannot take
  # over its menu entry, then install a new version alongside the first one.
  [[ $(find "$apps" -name '*.desktop' | wc -l) == 4 ]]
  cp "$menu" "$work/stable"
  [[ $(find "$TEST_DESKTOP" -name '*.desktop' | wc -l) == 4 ]]
  # Missing displays and blocked sandbox produce a native dialog, not a silent exit.
  rm -f "$HOME/result" "$HOME/dialog"
  if DISPLAY= "$target/launch.sh" 2>"$work/error"; then echo 'Missing display accepted' >&2; exit 1; fi
  grep -Fq 'X11' "$HOME/dialog"
  test ! -e "$HOME/result"
  touch "$HOME/blocked"
  if "$target/launch.sh" 2>"$work/error"; then echo 'Blocked sandbox accepted' >&2; exit 1; fi
  grep -Fq 'Песочница' "$HOME/dialog"
  test ! -e "$HOME/result"
  DISPLAY= "$target/desktop/launch-linux.sh" station --headless test-profile
  grep -Fxq test-profile "$HOME/headless"
  rm "$HOME/blocked"
  # Damaged executable, interrupted extraction, and two simultaneous launches.
  printf '#!/bin/sh\ntouch "$HOME/damaged"\n' > "$target/runtime/linux-x64/dotnet"
  "$target/launch.sh"
  test ! -e "$HOME/damaged"
  cmp "$target/runtime/linux-x64/dotnet" "$work/runtime/dotnet"
  rm "$target/runtime/linux-x64/dotnet"
  "$target/desktop/launch-linux.sh" --preflight & first=$!
  "$target/desktop/launch-linux.sh" --preflight & second=$!
  wait "$first"
  wait "$second"
  cmp "$target/runtime/linux-x64/dotnet" "$work/runtime/dotnet"
  WAYLAND_DISPLAY=absent "$target/launch.sh"
  grep -Fxq -- '--ozone-platform=x11' "$HOME/platform"
  python3 - "$target/launch.sh" "$work" <<'PYTEST'
import os, socket, subprocess, sys
with socket.socket(socket.AF_UNIX) as sock:
    sock.bind(sys.argv[2] + '/wayland-test')
    subprocess.run([sys.argv[1]], check=True, env=dict(os.environ, XDG_RUNTIME_DIR=sys.argv[2], WAYLAND_DISPLAY='wayland-test', DISPLAY=''))
PYTEST
  grep -Fxq -- '--ozone-platform=wayland' "$HOME/platform"
  rm "$payload/agent-desktop"
  make_installer v0.0.2-test
  if bash "$installer" --install-only 2>"$work/error"; then echo 'Missing Agent launcher accepted' >&2; exit 1; fi
  grep -Fq 'Incomplete Linux package for AgentDesktop' "$work/error"
  test ! -e "$parent/v0.0.2-test"
  cmp "$menu" "$work/stable"
  cp "$root/agent-desktop" "$payload/"
  # An internally broken but correctly hashed package must not replace the menu.
  cp "$payload/runtime/linux-x64.tar.gz" "$work/good-runtime"
  printf 'truncated' > "$payload/runtime/linux-x64.tar.gz"
  make_installer v0.0.2-bad-runtime
  if bash "$installer" --install-only 2>"$work/error"; then echo 'Invalid archive accepted' >&2; exit 1; fi
  grep -Fq '.NET 10' "$HOME/dialog"
  cmp "$menu" "$work/stable"
  mkdir "$work/unsupported"
  sed 's/10.0.13/9.0.13/g' "$work/runtime/dotnet" > "$work/unsupported/dotnet"
  chmod 755 "$work/unsupported/dotnet"
  tar -czf "$payload/runtime/linux-x64.tar.gz" -C "$work/unsupported" .
  make_installer v0.0.2-old-runtime
  if bash "$installer" --install-only 2>"$work/error"; then echo 'Unsupported .NET accepted' >&2; exit 1; fi
  grep -Fq '.NET 10' "$HOME/dialog"
  cmp "$menu" "$work/stable"
  cp "$work/good-runtime" "$payload/runtime/linux-x64.tar.gz"
  printf '39.8.10' > "$payload/runtime/electron-linux/version"
  make_installer v0.0.2-bad-electron
  if bash "$installer" --install-only 2>"$work/error"; then echo 'Incompatible Electron accepted' >&2; exit 1; fi
  grep -Fq 'Версия Electron' "$HOME/dialog"
  cmp "$menu" "$work/stable"
  printf '38.8.6' > "$payload/runtime/electron-linux/version"
  make_installer v0.0.2-test
  touch "$HOME/blocked"
  if bash "$installer" --install-only 2>"$work/error"; then echo 'Blocked upgrade published' >&2; exit 1; fi
  grep -Fq 'Песочница' "$HOME/dialog"
  cmp "$menu" "$work/stable"
  cmp "$shortcut" "$work/stable"
  rm "$HOME/blocked"
  launch_from_menu "$target/desktop/station"$'\n--agent-desktop'
  bash "$installer" --install-only
  test -x "$target/launch.sh"
  launch_from_menu "$parent/v0.0.2-test/desktop/station"$'\n--agent-desktop'
  [[ $(find "$apps" -name '*.desktop' | wc -l) == 4 ]]
  cmp "$menu" "$shortcut"
  [[ $(find "$TEST_DESKTOP" -name '*.desktop' | wc -l) == 4 ]]
  updated="$parent/v0.0.2-test"
  printf 'damaged' > "$updated/runtime/electron-linux/electron"
  if "$updated/launch.sh" 2>"$work/error"; then echo 'Damaged app accepted' >&2; exit 1; fi
  grep -Fq 'Повреждены' "$HOME/dialog"
  bash "$installer" --install-only
  cmp "$updated/runtime/electron-linux/electron" "$payload/runtime/electron-linux/electron"
  "$updated/launch.sh"
  rm -- "$shortcut"
  DISPLAY= XDG_SESSION_TYPE=tty bash "$installer" --install-only
  test ! -e "$shortcut"
  TEST_DESKTOP="$HOME/" bash "$installer" --install-only
  test ! -e "$HOME/${shortcut##*/}"
  # GNOME may lack GVfs metadata support. The executable shortcut must still work.
  mkdir -p "$work/gnome"
  printf '#!/bin/sh\nprintf "%%s\\n" "$@" > "$HOME/gio-args"\nexit 1\n' > "$work/gnome/gio"
  chmod 755 "$work/gnome/gio"
  PATH="$work/gnome:$PATH" XDG_CURRENT_DESKTOP=ubuntu:GNOME WAYLAND_DISPLAY=test DISPLAY= bash "$installer" --install-only
  grep -Fxq 'metadata::trusted' "$HOME/gio-args"
  test -x "$shortcut"
  cmp "$menu" "$shortcut"
  rm -- "$menu" "$shortcut"
  printf 'local customization\n' > "$work/custom"
  cp "$work/custom" "$menu"
  cp "$work/custom" "$shortcut"
  bash "$installer" --install-only
  cmp "$menu" "$work/custom"
  cmp "$shortcut" "$work/custom"
  rm -- "$menu" "$shortcut"
  ln -s "$work/custom" "$shortcut"
  ln -s "$work/custom" "$menu"
  bash "$installer" --install-only
  [[ -L $menu && -L $shortcut && $(cat "$work/custom") == 'local customization' ]]
  unset XDG_DATA_HOME
  bash "$installer" --install-only
  test -f "$HOME/.local/share/applications/org.mysticego.AgentDesktop.desktop"
fi
echo 'RUN installer checks passed.'
