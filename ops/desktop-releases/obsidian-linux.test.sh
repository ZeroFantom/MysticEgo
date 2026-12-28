#!/usr/bin/env bash
# No network, live session, profile or machine-wide MIME changes. An optional
# argument tests extraction of a previously downloaded official .deb instead.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
if (( $# )); then PACKAGE=$(realpath -- "$1"); fi
cd "$here"
bash -n obsidian-linux.sh
grep -Fxq '# @OBSIDIAN_SETUP@' linux-installer.sh
if (( EUID == 0 )); then echo 'Skipping interactive checks as root'; exit 0; fi
umask 077
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export HOME=$work/home XDG_DATA_HOME="$work/Профиль & Audit" XDG_CONFIG_HOME=$work/config
export XDG_CACHE_HOME=$work/cache XDG_RUNTIME_DIR=$work/runtime XDG_DATA_DIRS=$work/share TMPDIR=$work/tmp
export PATH="$work/bin:/usr/bin:/bin" DISPLAY=:fixture XDG_CURRENT_DESKTOP=XFCE
unset DBUS_SESSION_BUS_ADDRESS WAYLAND_DISPLAY CI
mkdir -p "$HOME" "$XDG_DATA_HOME/applications" "$XDG_CONFIG_HOME" "$XDG_RUNTIME_DIR" "$TMPDIR" "$work/bin"
apps=$XDG_DATA_HOME/applications
menu=$apps/org.mysticego.Obsidian.desktop
dest=$XDG_DATA_HOME/mysticego/apps/Obsidian
target=$XDG_DATA_HOME/mysticego/apps/AuditDesktop/vtest
mkdir -p "$target/desktop"
cp ../../desktop/electron-sandbox.sh "$target/desktop"
setup=$here/obsidian-linux.sh
grep -Fxq '  sha=e9423adc37eda5fd60abb335a4c3b5e008c204ec90dfb59b7ab68dc557bcaeaf' "$setup"
if [[ $# == 0 ]]; then
  pkg=$work/package
  mkdir -p "$pkg"/{DEBIAN,opt/Obsidian/resources,usr/share/icons/hicolor/256x256/apps}
  chmod 755 "$pkg/DEBIAN"
  printf '%s\n' 'Package: test-obsidian' 'Version: 1.0' 'Architecture: amd64' \
    'Maintainer: Test <test@example.invalid>' 'Description: fixture' >"$pkg/DEBIAN/control"
  touch "$pkg"/{opt/Obsidian/{chrome-sandbox,resources/obsidian.asar},usr/share/icons/hicolor/256x256/apps/obsidian.png}
  cat >"$pkg/opt/Obsidian/obsidian" <<'STUB'
#!/bin/sh
set -eu
[ -z "${ELECTRON_DISABLE_SANDBOX:-}${ELECTRON_RUN_AS_NODE:-}" ]
printf '%s\n' "$@" > "$HOME/received"
STUB
  chmod +x "$pkg/opt/Obsidian/obsidian"
  dpkg-deb --root-owner-group --build "$pkg" "$work/fixture.deb" >/dev/null
  export PACKAGE=$work/fixture.deb
  digest=$(sha256sum < "$PACKAGE")
  sed "s/^  sha=.*/  sha=${digest%% *}/" "$setup" >"$work/setup.sh"
  setup=$work/setup.sh
else
  export PACKAGE
fi
cat >"$work/bin/xdg-mime" <<'STUB'
#!/bin/sh
set -eu
case "$*" in
  'query default x-scheme-handler/obsidian') if [ -f "$HOME/handler" ]; then cat "$HOME/handler"; fi;;
  'default org.mysticego.Obsidian.desktop x-scheme-handler/obsidian') echo "$2" > "$HOME/handler";;
  *) exit 1;;
esac
STUB
cat >"$work/bin/kdialog" <<'STUB'
#!/bin/sh
touch "$HOME/asked"
[ "${TEST:-}" != decline ]
STUB
cat >"$work/bin/curl" <<'STUB'
#!/bin/sh
set -eu
touch "$HOME/download"
case "$*" in
  "-q --proto =https --proto-redir =https "*"--output obsidian.deb https://github.com/obsidianmd/obsidian-releases/releases/download/v1.16.2/obsidian_1.16.2_amd64.deb") ;;
  *) exit 1;;
esac
case "${TEST:-}" in
  offline) exit 7;;
  corrupt) echo invalid > obsidian.deb;;
  race) echo existing.desktop > "$HOME/handler"; cp -- "$PACKAGE" obsidian.deb;;
  *) cp -- "$PACKAGE" obsidian.deb;;
esac
STUB
printf '#!/bin/sh\n[ "${TEST:-}" = flatpak ] && [ "$*" = "info md.obsidian.Obsidian" ]\n' >"$work/bin/flatpak"
printf '#!/bin/sh\ncase "$2" in "Не удалось"*) touch "$HOME/failure";; esac\n' >"$work/bin/notify-send"
chmod +x "$work/bin/"*
ln -s /bin/true "$work/bin/update-desktop-database"
# Use the actual template's quoting function, then verify control returns to Audit.
sed -n '/^desktop_argument() {$/,/^}$/p' linux-installer.sh >"$work/run"
cat >>"$work/run" <<'RUN'
set -eu -o pipefail
product=$1 mode=$2 setup=$3 target=$4 data=$XDG_DATA_HOME
. "$setup"
touch "$HOME/launched"
RUN
run() {
  rm -f "$HOME"/{launched,asked,download,failure}
  bash "$work/run" "${1:-AuditDesktop}" "${2:-}" "$setup" "$target"
  [[ -f $HOME/launched ]]
  ! compgen -G "$XDG_DATA_HOME/mysticego/apps/.obsidian.*" >/dev/null || exit 1
}
skip() { run "$@"; [[ ! -e $HOME/asked && ! -e $HOME/download && ! -e $HOME/failure ]]; }
skip AgentDesktop
skip LocalDesktop
skip CloudDesk
skip AuditDesktop --check
skip AuditDesktop --install-only
CI=true skip
DISPLAY= skip
TEST=flatpak skip
touch "$apps/obsidian_obsidian.desktop"
skip
rm "$apps/obsidian_obsidian.desktop"
ln -s /bin/false "$work/bin/obsidian"
skip
rm "$work/bin/obsidian"
echo other.desktop > "$HOME/handler"
skip
[[ $(cat "$HOME/handler") == other.desktop ]]
rm "$HOME/handler"
TEST=decline run
[[ -f $HOME/asked && ! -e $HOME/download && ! -e $HOME/failure ]]
for problem in offline corrupt; do
  TEST=$problem run
  [[ -f $HOME/failure && ! -e $dest && ! -e $menu && ! -e $HOME/handler ]]
done
TEST=race run
[[ ! -e $dest && ! -e $menu && $(cat "$HOME/handler") == existing.desktop ]]
rm "$HOME/handler"
DISPLAY= WAYLAND_DISPLAY=fixture run
[[ -x $dest/open.sh && ! -e $dest/chrome-sandbox && -x $dest/obsidian && -f $menu ]]
[[ $(cat "$HOME/handler") == org.mysticego.Obsidian.desktop ]]
grep -Fxq 'MimeType=x-scheme-handler/obsidian;' "$menu"
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$menu"; fi
if [[ $# == 0 ]]; then
  ELECTRON_DISABLE_SANDBOX=1 ELECTRON_RUN_AS_NODE=1 "$dest/open.sh" 'obsidian://choose-vault'
  [[ $(cat "$HOME/received") == 'obsidian://choose-vault' ]]
  if "$dest/open.sh" --help; then exit 1; fi
fi
skip
echo 'PASS: optional Obsidian setup for graphical AuditDesktop installations'
