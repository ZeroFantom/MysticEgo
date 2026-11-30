#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
command -v kpackagetool6 >/dev/null || { echo "Plasma 6 kpackagetool6 required" >&2; exit 1; }
for id in ru.isdarkline.mysticego.audit ru.isdarkline.mysticego.orchestra; do
    if kpackagetool6 --type Plasma/Applet --show "$id" >/dev/null 2>&1; then
        kpackagetool6 --type Plasma/Applet --upgrade "./$id"
    else
        kpackagetool6 --type Plasma/Applet --install "./$id"
    fi
done
echo "Add MysticEgo Audit and MysticEgo Orchestra in Plasma Edit Mode > Add Widgets."
