#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
role=$1
shift
runtime="$root/runtime/linux-x64"
electron="$root/runtime/electron-linux/electron"

fail() {
    printf 'MysticEgo: %s\n' "$1" >&2
    if [ "$headless" != yes ]; then
        # The launcher runs under Terminal=false. Never forward raw process output.
        { kdialog --title MysticEgo --error "$1" ||
          zenity --error --title=MysticEgo --no-markup --text="$1" ||
          notify-send -u critical MysticEgo "$1" ||
          xmessage -center -title MysticEgo "$1" || :; } 2>/dev/null
    fi
    exit 2
}

headless=no
[ "${1:-}" != --headless ] || headless=yes

has_runtime() {
    [ ! -L "$1" ] && [ -x "$1/dotnet" ] && [ ! -L "$1/dotnet" ] || return 1
    if [ -f "$1/.runtime.sha256" ]; then
        (cd "$1" && sha256sum --status -c .runtime.sha256) || return 1
    elif [ "$1" = "$runtime" ] && [ -f "$root/.installer-sha256" ]; then
        return 1
    fi
    runtimes=$("$1/dotnet" --list-runtimes 2>/dev/null) || return 1
    printf '%s\n' "$runtimes" | grep -q '^Microsoft\.NETCore\.App 10\.0\.'
}

# Serialize extraction only. Do not retain the lock while the application runs.
repair_runtime() (
    flock -x 9 || exit 1
    if has_runtime "$runtime"; then exit 0; fi
    [ ! -L "$runtime" ] || exit 1
    stage=$(mktemp -d "$root/runtime/.dotnet.XXXXXX") || exit 1
    trap 'rm -rf -- "$stage"' EXIT
    trap 'exit 1' HUP INT TERM
    tar -xzf "$root/runtime/linux-x64.tar.gz" --no-same-owner -C "$stage" || exit 1
    has_runtime "$stage" || exit 1
    (cd "$stage" && find . -type f ! -name .runtime.sha256 -exec sha256sum -- {} + >.runtime.sha256) || exit 1
    if [ -e "$runtime" ]; then
        # Only the disposable runtime is replaced, never settings, models or app data.
        mv -T -- "$runtime" "$stage.previous" || exit 1
    fi
    if ! mv -T -- "$stage" "$runtime"; then
        if [ -d "$stage.previous" ]; then mv -T -- "$stage.previous" "$runtime"; fi
        exit 1
    fi
    rm -rf -- "$stage.previous"
) 9<"$root/runtime"

if [ -f "$root/.installer-sha256" ]; then
    (cd "$root" && sha256sum --status -c .launch.sha256) ||
        fail 'Повреждены файлы MysticEgo. Повторно запустите установщик этой версии.'
fi
if ! has_runtime "$runtime"; then
    repair_runtime || fail 'Не удалось восстановить .NET 10. Проверьте свободное место и повторно запустите установщик.'
fi
export MYSTICEGO_DOTNET="$runtime/dotnet"
if [ "$headless" = yes ]; then
    shift
    if [ "$role" = control ]; then
        exec "$MYSTICEGO_DOTNET" "$root/runtime/app/bin/MysticEgo.Installer.dll" --lab --no-browser --root "$root" "$@"
    fi
    profile=$1
    shift
    exec "$MYSTICEGO_DOTNET" "$root/runtime/app/bin/MysticEgo.Installer.dll" --join "$profile" --root "$root" "$@"
fi

[ "$(id -u)" != 0 ] || fail 'Откройте MysticEgo от имени обычного пользователя.'
[ -x "$electron" ] || fail 'Electron недоступен. Повторите установку на диск, разрешающий запуск программ.'
# A path-specific AppArmor profile can permit Electron even when unshare(1)
# fails. Probe the actual release binary at its final path, with its sandbox.
unset ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX
version=$(cat "$root/runtime/electron-linux/version" 2>/dev/null || :)
if ! printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
    fail 'Не найдена версия Electron. Повторно запустите установщик.'
fi
if ! probe=$(ulimit -c 0; timeout 12 "$electron" --version 2>&1); then
    case "$probe" in
        *sandbox*|*namespace*|*AppArmor*)
            helper="$root/runtime/electron-linux/chrome-sandbox"
            if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || :)" = 1 ]; then
                fail 'Песочница Electron недоступна. В Ubuntu с AppArmor попросите администратора проверить разрешение userns для установленного Electron. Не отключайте AppArmor.'
            elif [ "$(stat -c '%u:%a' -- "$helper" 2>/dev/null || :)" != '0:4755' ]; then
                fail 'Песочница Electron недоступна. Попросите администратора проверить userns или совместимый системный SUID helper chrome-sandbox. Не запускайте приложение через sudo.'
            fi
            fail 'Песочница Electron недоступна. Попросите администратора проверить userns, версию chrome-sandbox и параметры диска nosuid.'
            ;;
        *'error while loading shared libraries'*)
            fail 'Не хватает системных библиотек Electron. Установите компоненты графического рабочего стола через менеджер программ.'
            ;;
        *) fail 'Не удалось запустить Electron. Повторите установку или откройте предыдущую версию.' ;;
    esac
fi
printf '%s\n' "$probe" | grep -Fxq -- "v$version" ||
    fail 'Версия Electron не соответствует пакету. Повторно запустите установщик.'
[ "$role" != --preflight ] || exit 0

case "${WAYLAND_DISPLAY:-}" in
    /*) socket=$WAYLAND_DISPLAY ;;
    ?*) socket=${XDG_RUNTIME_DIR:+$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY} ;;
    *) socket= ;;
esac
if [ -S "$socket" ]; then
    platform=wayland
elif [ -n "${DISPLAY:-}" ]; then
    platform=x11
else
    fail 'Нет графической сессии X11 или Wayland. Откройте MysticEgo из меню рабочего стола.'
fi
"$electron" "--ozone-platform=$platform" "$root/desktop/$role" "$@" ||
    fail 'Не удалось открыть MysticEgo. Проверьте доступ к графической сессии и повторите запуск из меню рабочего стола.'
