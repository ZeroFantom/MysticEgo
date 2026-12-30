# Included only in the interactive Audit installer. Never run from the app.
(
  [[ $product == AuditDesktop && -z $mode && $EUID != 0 && -z ${CI:-} &&
     -n ${DISPLAY:-}${WAYLAND_DISPLAY:-} ]] || exit 0
  umask 077
  mime=x-scheme-handler/obsidian
  id=org.mysticego.Obsidian.desktop
  apps="$data/applications"
  dest="$data/mysticego/apps/Obsidian"
  # A different handler, even one we don't recognise, belongs to the user.
  handler() { xdg-mime query default "$mime" 2>/dev/null; }
  present() {
    local dir dirs file
    [[ -n $(handler) || -e $dest || -L $dest ]] && return 0
    command -v obsidian >/dev/null && return 0
    [[ -x /opt/Obsidian/obsidian || -x /snap/bin/obsidian || -x /var/lib/snapd/snap/bin/obsidian ]] && return 0
    if command -v flatpak >/dev/null && flatpak info md.obsidian.Obsidian >/dev/null 2>&1; then return 0; fi
    IFS=: read -r -a dirs <<<"${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
    for dir in "$data" "${dirs[@]}" "$data/flatpak/exports/share" /var/lib/flatpak/exports/share /var/lib/snapd/desktop; do
      [[ $dir == /* ]] || continue
      for file in "$dir/applications/"{md.obsidian.Obsidian,obsidian,obsidian_obsidian}.desktop "$dir/applications/$id"; do
        [[ ! -e $file && ! -L $file ]] || return 0
      done
    done
    return 1
  }
  present && exit 0
  command -v xdg-mime >/dev/null || exit 1
  question='Установить Obsidian 1.16.2 для просмотра памяти ассистента в Audit? Загрузим официальный пакет с GitHub (103 МиБ) только для вашего пользователя и свяжем с ним ссылки obsidian://. Можно пропустить и пользоваться Audit без Obsidian.'
  if command -v kdialog >/dev/null; then
    kdialog --title 'MysticEgo Audit' --yes-label Установить --no-label Пропустить --yesno "$question" || exit 0
  elif command -v zenity >/dev/null; then
    zenity --question --title='MysticEgo Audit' --no-markup --ok-label=Установить --cancel-label=Пропустить --text="$question" || exit 0
  elif command -v xmessage >/dev/null; then
    xmessage -center -title 'MysticEgo Audit' -buttons 'Установить:0,Пропустить:1' "$question" || exit 0
  else
    printf '%s\n' 'Нет графического диалога. Установка Obsidian пропущена.' >&2
    exit 0
  fi
  command -v dpkg-deb >/dev/null || exit 1
  # The Audit lock was released before the dialog. Serialize simultaneous
  # confirmations and check again after downloading before publishing anything.
  exec 8<"$apps" || exit 1
  flock -n 8 || exit 0
  present && exit 0
  tmp=$(mktemp -d "$data/mysticego/apps/.obsidian.XXXXXXXX") || exit 1
  trap 'rm -rf -- "$tmp"' EXIT
  cd -- "$tmp" || exit 1
  notify-send 'MysticEgo Audit' 'Загружаем и проверяем Obsidian. После этого откроется Audit.' 2>/dev/null || :
  url=https://github.com/obsidianmd/obsidian-releases/releases/download/v1.16.2/obsidian_1.16.2_amd64.deb
  sha=e9423adc37eda5fd60abb335a4c3b5e008c204ec90dfb59b7ab68dc557bcaeaf
  curl -q --proto '=https' --proto-redir '=https' --location --max-redirs 5 --connect-timeout 10 \
    --max-time 180 --max-filesize 120000000 --fail --silent --show-error --output obsidian.deb "$url" || exit 1
  printf '%s  obsidian.deb\n' "$sha" | sha256sum --check --status - || exit 1
  # Extract data only. Do not execute maintainer scripts or install a setuid helper.
  dpkg-deb --extract obsidian.deb pkg || exit 1
  app=pkg/opt/Obsidian
  [[ -x $app/obsidian && -f $app/resources/obsidian.asar ]] || exit 1
  rm -f -- "$app/chrome-sandbox" || exit 1
  cp -- "$target/desktop/electron-sandbox.sh" "$app/sandbox.sh" || exit 1
  cp -- pkg/usr/share/icons/hicolor/256x256/apps/obsidian.png "$app/icon.png" || exit 1
  cat >"$app/open.sh" <<'SH' || exit 1
#!/bin/sh
set -eu
cd -- "$(dirname -- "$0")"
. ./sandbox.sh
case "$#:${1:-}" in 0:|1:obsidian://*) ;; *) exit 2;; esac
exec ./obsidian "$@"
SH
  chmod 700 "$app/open.sh" || exit 1
  quoted=$(desktop_argument "$dest") || exit 1
  cat >entry <<EOF || exit 1
[Desktop Entry]
Type=Application
Name=Obsidian
Exec=/usr/bin/env -C "$quoted" ./open.sh %u
Icon=${dest//\\/\\\\}/icon.png
StartupWMClass=md.obsidian.Obsidian
Terminal=false
Categories=Office;
MimeType=$mime;
EOF
  present && exit 0
  mv -nT -- "$app" "$dest" || exit 1
  [[ ! -e $app ]] || exit 0
  if ! mv -nT -- entry "$apps/$id" || [[ -e entry ]]; then
    mv -T -- "$dest" "$app" || :
    exit 1
  fi
  update-desktop-database "$apps" 2>/dev/null || :
  # Restrict registration to obsidian: and leave PDF and Markdown defaults intact.
  current=$(handler) || exit 1
  [[ -z $current || $current == "$id" ]] || exit 0
  xdg-mime default "$id" "$mime" || exit 1
  [[ $(handler) == "$id" ]] || exit 1
) || {
  message='Не удалось настроить Obsidian. Audit уже установлен. Открыть заметки можно из папки экспорта.'
  printf '%s\n' "$message" >&2
  notify-send 'MysticEgo Audit' "$message" 2>/dev/null ||
    kdialog --title 'MysticEgo Audit' --sorry "$message" 2>/dev/null ||
    zenity --warning --title='MysticEgo Audit' --no-markup --text="$message" 2>/dev/null || :
}
