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
mkdir -p "$HOME" "$XDG_DATA_HOME"
apps="$XDG_DATA_HOME/applications"
payload="$work/payload"
mkdir -p "$payload"/{runtime/{electron-linux,app/bin,linux-x64},desktop/{station,local,control},tools/MysticEgo.CloudDesk/{out,dist,desktop}}
touch "$payload"/{LICENSE,runtime/linux-x64.tar.gz,runtime/app/bin/MysticEgo.Installer.dll,desktop/{station,local,control}/main.mjs}
touch "$payload/tools/MysticEgo.CloudDesk"/{out/CloudDesk.dll,dist/index.html}
cp "$root"/{agent-desktop,audit-desktop,local-desktop} "$payload/"
cp "$root/desktop/launch-linux.sh" "$payload/desktop/"
cp "$root"/desktop/station/{audit,agent}-icon.png "$payload/desktop/station/"
cp "$root/desktop/local/local-icon.png" "$payload/desktop/local/"
cp "$root/tools/MysticEgo.CloudDesk/desktop/icon.png" "$payload/tools/MysticEgo.CloudDesk/desktop/"
# Stop before running Electron or accessing any real profile.
cat >"$payload/runtime/electron-linux/electron" <<'STUB'
#!/bin/sh
set -eu
[ "${1:-}" != --disable-setuid-sandbox ] || shift
printf '%s\n' "$@" > "$HOME/result.tmp"
mv "$HOME/result.tmp" "$HOME/result"
STUB
chmod 755 "$payload/runtime/electron-linux/electron"
printf '#!/bin/sh\nexit 1\n' > "$payload/runtime/linux-x64/dotnet"
chmod 755 "$payload/runtime/linux-x64/dotnet"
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
  local expected=$1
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
  parent="$XDG_DATA_HOME/mysticego/apps/$product"
  target="$parent/v0.0.1-test"
  make_installer v0.0.1-test
  test ! -x "$installer"
  bash "$installer" --check
  test ! -e "$menu"
  if (( EUID == 0 )); then continue; fi
  rm -f -- "$HOME/result"
  bash "$installer" --install-only
  test ! -e "$HOME/result"
  test -x "$target/launch.sh"
  test ! -e "$XDG_CONFIG_HOME/autostart"
  grep -Fxq "X-MysticEgo-Product=$product" "$menu"
  case "$product" in
    CloudDesk) expected=CloudDesk;;
    AuditDesktop) expected="$target/desktop/station";;
    AgentDesktop) expected="$target/desktop/station"$'\n--agent-desktop';;
    LocalDesktop) expected="$target/desktop/local"; grep -Fxq 'Name=MysticEgo Local' "$menu";;
  esac
  launch_from_menu "$expected"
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
  rm "$payload/agent-desktop"
  make_installer v0.0.2-test
  if bash "$installer" --install-only 2>"$work/error"; then echo 'Missing Agent launcher accepted' >&2; exit 1; fi
  grep -Fq 'Incomplete Linux package for AgentDesktop' "$work/error"
  test ! -e "$parent/v0.0.2-test"
  cmp "$menu" "$work/stable"
  cp "$root/agent-desktop" "$payload/"
  make_installer v0.0.2-test
  bash "$installer" --install-only
  test -x "$target/launch.sh"
  launch_from_menu "$parent/v0.0.2-test/desktop/station"$'\n--agent-desktop'
  [[ $(find "$apps" -name '*.desktop' | wc -l) == 4 ]]
  rm -- "$menu"
  printf 'local customization\n' > "$work/custom"
  cp "$work/custom" "$menu"
  bash "$installer" --install-only
  cmp "$menu" "$work/custom"
  rm -- "$menu"
  ln -s "$work/custom" "$menu"
  bash "$installer" --install-only
  [[ -L $menu && $(cat "$work/custom") == 'local customization' ]]
  unset XDG_DATA_HOME
  bash "$installer" --install-only
  test -f "$HOME/.local/share/applications/org.mysticego.AgentDesktop.desktop"
fi
echo 'RUN installer checks passed.'
