# Source before any Electron process, including --version and detached children.
# Chromium prefers chrome-sandbox beside the executable even when that file
# cannot be setuid in a per-user installation. installers.sh omits that copy.
unset ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX
mystic_sandbox_helper() {
    # Never point Chromium at a helper controlled by the installing user.
    case "$1" in /*) ;; *) return 1;; esac
    [ -f "$1" ] && [ -x "$1" ] && [ -u "$1" ] || return 1
    mystic_real=$(readlink -f -- "$1") || return 1
    [ "$(stat -c '%u:%a' -- "$mystic_real")" = 0:4755 ] || return 1
    mystic_dir=$(dirname -- "$mystic_real")
    while [ "$mystic_dir" != / ]; do
        [ "$(stat -c %u -- "$mystic_dir")" = 0 ] && [ ! -w "$mystic_dir" ] || return 1
        mystic_dir=$(dirname -- "$mystic_dir")
    done
    export CHROME_DEVEL_SANDBOX="$mystic_real"
}
mystic_requested=${CHROME_DEVEL_SANDBOX:-}
unset CHROME_DEVEL_SANDBOX
for mystic_path in "$mystic_requested" \
    /usr/local/lib/mysticego/chrome-sandbox /usr/local/libexec/mysticego/chrome-sandbox \
    /usr/lib/mysticego/chrome-sandbox /opt/mysticego/chrome-sandbox \
    /usr/lib/chromium/chrome-sandbox /usr/lib/chromium-browser/chrome-sandbox; do
    if mystic_sandbox_helper "$mystic_path"; then break; fi
done
# Without a helper Chromium may still use the kernel user namespace sandbox.
# If neither method is usable the caller must stop and show a diagnostic.
unset mystic_requested mystic_path mystic_real mystic_dir
