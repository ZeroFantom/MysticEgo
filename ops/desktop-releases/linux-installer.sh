#!/usr/bin/env bash
set -euo pipefail
product='@PRODUCT@'
version='@VERSION@'
digest='@DIGEST@'
mode=${1:-}
case "$mode" in
  --help|-h) printf '%s\n' "$product $version (Linux x86_64)" "bash $0 [--install-only | --check | --help]"; exit 0;;
  --check|--install-only|'') ;;
  *) echo 'Unknown option.' >&2; exit 2;;
esac
fail(){
  printf '%s\n' "$1" >&2
  if [[ $mode != --check && $EUID != 0 ]]; then
    { kdialog --title MysticEgo --error "$1" ||
      zenity --error --title=MysticEgo --no-markup --text="$1" ||
      notify-send -u critical MysticEgo "$1" ||
      xmessage -center -title MysticEgo "$1" || :; } 2>/dev/null
  fi
  exit 1
}
[[ $(uname -m) == x86_64 ]] || fail 'Требуется Linux x86_64. Скачайте пакет для своей системы.'
[[ $EUID != 0 || $mode == --check ]] || fail 'Откройте установщик от имени обычного пользователя.'
self=$(realpath -- "$0")
line=$(awk '/^__MYSTICEGO_PAYLOAD__$/{print NR+1;exit}' "$self")
[[ $line =~ ^[0-9]+$ ]] || fail 'Установщик повреждён. Скачайте его заново.'
actual=$(tail -n +"$line" -- "$self" | sha256sum)
[[ $actual == "$digest "* ]] || { echo 'Installer integrity check failed.' >&2; fail 'Установщик повреждён. Скачайте его заново.'; }
case "$product" in
  AuditDesktop) entry=audit-desktop; icon=desktop/station/audit-icon.png; title=AuditDesktop;;
  AgentDesktop) entry=agent-desktop; icon=desktop/station/agent-icon.png; title=AgentDesktop;;
  LocalDesktop) entry=local-desktop; icon=desktop/local/local-icon.png; title=Local;;
  CloudDesk) entry=tools/MysticEgo.CloudDesk/run.sh; icon=tools/MysticEgo.CloudDesk/desktop/icon.png; title=CloudDesk;;
  *) echo 'Unknown product.' >&2; exit 1;;
esac
verify(){
  [[ -f $1/launch.sh && ! -L $1/launch.sh && -x $1/launch.sh && -x $1/runtime/electron-linux/electron &&
     -f $1/runtime/linux-x64.tar.gz && -f $1/LICENSE && -f $1/$entry && ! -L $1/$entry ]] || return 1
  if [[ $product == CloudDesk ]]; then
    [[ -f $1/tools/MysticEgo.CloudDesk/out/CloudDesk.dll && -f $1/tools/MysticEgo.CloudDesk/dist/index.html ]]
  else
    [[ -x $1/$entry && -x $1/desktop/launch-linux.sh && -f $1/runtime/app/bin/MysticEgo.Installer.dll &&
       -s $1/runtime/electron-linux/version &&
       -f $1/desktop/station/main.mjs && -f $1/desktop/local/main.mjs && -f $1/desktop/control/main.mjs ]]
  fi
}
extract_checked(){
  tail -n +"$line" -- "$self" | tar -xzf - --no-same-owner -C "$stage" ||
    fail 'Не удалось распаковать пакет. Проверьте свободное место и повторите установку.'
  verify "$stage" || { printf 'Incomplete Linux package for %s.\n' "$product" >&2; fail 'Пакет неполный. Скачайте установщик заново.'; }
}
umask 077
if [[ $mode == --check ]]; then
  stage=$(mktemp -d)
  trap 'rm -rf -- "$stage"' EXIT
  extract_checked
  printf 'Verified %s %s\n' "$product" "$version"
  exit
fi
data="${XDG_DATA_HOME:-$HOME/.local/share}"
[[ $data == /* && $data != *[[:cntrl:]]* ]] || { echo 'Invalid application data directory.' >&2; exit 1; }
parent="$data/mysticego/apps/$product"
mkdir -p -- "$parent" || fail 'Нет доступа к папке приложений. Проверьте права на запись.'
target="$parent/$version"
[[ ! -L $target ]] || fail 'Папка приложения является ссылкой. Выберите другую папку для установки.'
# Check before extraction: test -x also fails for files on a noexec mount.
if command -v findmnt >/dev/null 2>&1; then
  options=$(findmnt -n -o OPTIONS -T "$parent" 2>/dev/null || true)
  if [[ ,$options, == *,noexec,* ]]; then
    fail 'С диска нельзя запускать приложения (noexec). Выберите диск с разрешением запуска для XDG_DATA_HOME.'
  fi
fi
# Only repair a copy installed from this exact payload. Keep unrelated files intact.
exec 9<"$parent"
flock -x 9 || fail 'Для безопасной установки требуется flock. Установите util-linux через менеджер программ.'
if [[ -e $target && $(cat "$target/.installer-sha256" 2>/dev/null) != "$digest" ]]; then
  fail 'В папке уже есть другая сборка. Скачайте новую версию или выберите исходный установщик.'
fi
valid_install(){
  verify "$target" && { [[ $product == CloudDesk ]] || (cd "$target" && sha256sum --status -c .launch.sha256); }
}
if ! valid_install; then
  stage=$(mktemp -d "$parent/.install.XXXXXXXX") || fail 'Проверьте свободное место и права на запись в папку приложений.'
  trap 'rm -rf -- "$stage"' EXIT
  extract_checked
  if [[ $product != CloudDesk ]]; then
    (cd "$stage" && sha256sum -- launch.sh "$entry" desktop/launch-linux.sh desktop/electron-sandbox.sh desktop/{station,local,control}/main.mjs \
        runtime/app/bin/MysticEgo.Installer.dll runtime/electron-linux/{electron,version} runtime/linux-x64.tar.gz >.launch.sha256)
  fi
  printf '%s\n' "$digest" > "$stage/.installer-sha256"
  if [[ -d $target ]]; then
    # Keep the damaged directory as a backup, including any unknown local files.
    mv -T -- "$target" "$stage.previous"
  fi
  if ! mv -T -- "$stage" "$target"; then
    if [[ -d $stage.previous ]]; then mv -T -- "$stage.previous" "$target"; fi
    exit 1
  fi
fi
# Probe the final path (AppArmor rules are path-specific) before publishing
# the menu entry. A failed upgrade leaves the previous version selectable.
if [[ $product != CloudDesk ]]; then
  "$target/desktop/launch-linux.sh" --preflight 9<&-
fi
# Both manual installation and the updater use the same per-product menu ID.
# A failed verification above leaves the previous launcher in place.
desktop_argument() {
  # Escape the Exec argument before desktop string escaping. env -C accepts
  # paths containing '=' or '%' and executes the launcher without a shell.
  local quoted=${1//\\/\\\\}
  quoted=${quoted//\"/\\\"}
  quoted=${quoted//\$/\\\$}
  quoted=${quoted//\`/\\\`}
  quoted=${quoted//%/%%}
  printf '%s' "${quoted//\\/\\\\}"
}
install_shortcut() (
  local apps="$1" kind="$2" file temp quoted image=application-x-executable
  file="$apps/org.mysticego.$product.desktop"
  mkdir -p -- "$apps" || exit 1
  if [[ -L $file || -e $file && ! -f $file ]] ||
     { [[ -f $file ]] && ! grep -Fxq -- "X-MysticEgo-Product=$product" "$file"; }; then
    printf 'Leaving existing shortcut unchanged: %s\n' "$file" >&2
    return 0
  fi
  temp=$(mktemp "$apps/.mysticego.XXXXXXXX") || exit 1
  trap 'rm -f -- "$temp"' EXIT
  quoted=$(desktop_argument "$target") || exit 1
  if [[ -f $target/$icon ]]; then image="${target//\\/\\\\}/$icon"; fi
  cat >"$temp" <<EOF || exit 1
[Desktop Entry]
Type=Application
Name=MysticEgo $title
Exec=/usr/bin/env -C "$quoted" ./launch.sh
Icon=$image
Terminal=false
Categories=Utility;
X-MysticEgo-Product=$product
EOF
  if [[ $kind == desktop ]]; then chmod 700 -- "$temp" || exit 1; fi
  mv -fT -- "$temp" "$file" || exit 1
  # GNOME with Desktop Icons uses GVfs metadata. Plain Plasma only needs +x.
  if [[ $kind == desktop && ${XDG_CURRENT_DESKTOP:-} == *GNOME* ]] && command -v gio >/dev/null; then
    gio set -n "$file" metadata::trusted true 2>/dev/null ||
      printf 'Allow launching the shortcut in the desktop file properties: %s\n' "$file" >&2
  fi
)
desktop_directory() {
  local dir='' config="${XDG_CONFIG_HOME:-$HOME/.config}/user-dirs.dirs"
  if command -v xdg-user-dir >/dev/null; then
    dir=$(xdg-user-dir DESKTOP) || return 1
  elif [[ -f $config ]]; then
    # Some minimal installations ship only user-dirs.dirs. Never source it.
    dir=$(sed -n 's/^XDG_DESKTOP_DIR="\(.*\)"$/\1/p' "$config") || return 1
    if [[ $dir == '$HOME/'* ]]; then dir="$HOME/${dir:6}"; fi
  else
    dir="$HOME/Desktop"
  fi
  [[ $dir == /* && $dir != *[[:cntrl:]]* ]] || return 1
  # A desktop directory pointing at HOME means desktop icons are disabled.
  [[ ! $dir -ef $HOME ]] || return 1
  printf '%s\n' "$dir"
}
install_shortcut "$data/applications" menu
if [[ -n ${DISPLAY:-}${WAYLAND_DISPLAY:-} || ${XDG_SESSION_TYPE:-} == @(x11|wayland) ]]; then
  if desktop=$(desktop_directory); then
    install_shortcut "$desktop" desktop ||
      printf 'Desktop shortcut unavailable. Use the applications menu for MysticEgo %s.\n' "$title" >&2
  fi
fi
exec 9<&-
printf 'Installed: %s\n' "$target"
[[ $mode == --install-only ]] && exit 0
# @OBSIDIAN_SETUP@
exec "$target/launch.sh"
__MYSTICEGO_PAYLOAD__
