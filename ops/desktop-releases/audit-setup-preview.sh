#!/usr/bin/env bash
# Called by the PR workflow after both input ZIPs have passed the pinned digest check.
set -euo pipefail
[[ ${SOURCE_SHA:?} =~ ^[0-9a-f]{40}$ && $(git rev-parse HEAD) == "$SOURCE_SHA" ]]
version="v0-audit-preview-${SOURCE_SHA:0:12}"
work=$(mktemp -d "${RUNNER_TEMP:?}/audit-package.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
output="$RUNNER_TEMP/artifact"
mkdir "$output"

for app in frontend desktop; do
  npm --prefix "$app" ci --ignore-scripts --no-audit --no-fund
  npm --prefix "$app" run build
done
for project in core/Api.Auth services/Api.{Orchestra,Global,Local,Agent,AuditOrchestra,Capacity} tools/MysticEgo.Installer; do
  dotnet build "$project/${project##*/}.csproj" -c Release
done
dotnet publish desktop/StationBootstrap/AuditDesktop.csproj -c Release -r win-x64 --self-contained false -o "$work/launcher"

# Only inherit runtime files. Build a fresh tree for each OS without developer tools.
for platform in linux-x64 win-x64; do
  zipname="MysticEgo-Desktop-$platform.zip"
  stage="$work/$platform"
  root="$stage/MysticEgo"
  unzip -q "$RUNNER_TEMP/previous/$zipname" 'MysticEgo/runtime/*' -d "$stage"
  test -s "$root/runtime/avatars/mysticego.vrm"
  python3 ops/desktop-releases/refresh-runtime.py "$root/runtime/app/bin"
  mkdir -p "$root/runtime/app/web"
  for panel in agent audit global local orchestra; do
    rm -rf -- "$root/runtime/app/web/$panel"
    cp -a "frontend/apps/$panel/dist" "$root/runtime/app/web/$panel"
  done
  git archive HEAD LICENSE docs/legal desktop | tar -xf - -C "$root"
  cp -a desktop/dist "$root/desktop/"
  test -s "$root/desktop/dist/index.html"
  printf '%s\n' "$SOURCE_SHA" > "$root/SOURCE_SHA"
  if [[ $platform == linux-x64 ]]; then
    git archive HEAD audit-desktop | tar -xf - -C "$root"
    # Match the runtime tested with the existing Kubuntu sandbox component.
    curl --fail --location --retry 3 --output "$work/electron.zip" https://github.com/electron/electron/releases/download/v39.8.10/electron-v39.8.10-linux-x64.zip
    echo "92e8b031fa5327c78a972279fd75fc8503fcd1773401809f4557e4de583eabd1  $work/electron.zip" | sha256sum --strict -c -
    rm -rf -- "$root/runtime/electron-linux"
    unzip -q "$work/electron.zip" -d "$root/runtime/electron-linux"
    test -x "$root/runtime/electron-linux/electron"
    test -x "$root/audit-desktop"
  else
    cp "$work/launcher"/AuditDesktop.{exe,dll,deps.json,runtimeconfig.json} "$root/"
  fi
  (cd "$stage" && zip -qr -0 "$work/$zipname" MysticEgo)
done

bash ops/desktop-releases/installers.sh "$work/linux-x64/MysticEgo" "$work" "$version" --audit-preview
linux=MysticEgo-AuditDesktop-linux-x64.run
windows=MysticEgo-AuditDesktop-win-x64.exe
(
  export HOME="$work/home"
  export XDG_DATA_HOME="$HOME/.local/share" XDG_CONFIG_HOME="$HOME/.config" XDG_CACHE_HOME="$HOME/.cache"
  mkdir -p "$XDG_CONFIG_HOME" "$HOME/Рабочий стол"
  printf '%s\n' 'XDG_DESKTOP_DIR="$HOME/Рабочий стол"' > "$XDG_CONFIG_HOME/user-dirs.dirs"
  xvfb-run -a bash "$work/$linux" --install-only
  app="$XDG_DATA_HOME/mysticego/apps/AuditDesktop/$version"
  test "$(cat "$app/SOURCE_SHA")" = "$SOURCE_SHA"
  (cd "$app" && sha256sum --strict -c .launch.sha256)
  cmp "$app/desktop/station/main.mjs" desktop/station/main.mjs
  cmp "$app/desktop/station/message-notices.mjs" desktop/station/message-notices.mjs
  cmp "$app/desktop/station/single-instance.mjs" desktop/station/single-instance.mjs
  for module in index.mjs metadata.mjs graph.mjs credentials.mjs transport.mjs answer.mjs embeddings.mjs passages.mjs session.mjs view.js view.css decision-store.mjs decisions.mjs decisions-view.js decisions-view.css obsidian.mjs obsidian-snapshot.mjs; do
    cmp "$app/desktop/station/knowledge/$module" "desktop/station/knowledge/$module"
  done
  cmp "$app/desktop/station/local-presence.mjs" desktop/station/local-presence.mjs
  cmp "$app/desktop/launch-linux.sh" desktop/launch-linux.sh
  cmp "$app/desktop/dist/index.html" desktop/dist/index.html
  cmp "$app/runtime/app/web/audit/index.html" frontend/apps/audit/dist/index.html
  shortcut=org.mysticego.AuditDesktop.desktop
  test -x "$HOME/Рабочий стол/$shortcut"
  cmp "$HOME/Рабочий стол/$shortcut" "$XDG_DATA_HOME/applications/$shortcut"
  grep -Fxq "Exec=/usr/bin/env -C \"$app\" ./launch.sh" "$XDG_DATA_HOME/applications/org.mysticego.AuditDesktop.desktop"
)

mv "$work/$linux" "$work/$windows" "$output/"
cd "$output"
printf '%s\n' "$SOURCE_SHA" > SOURCE_SHA
sha256sum "$linux" "$windows" SOURCE_SHA > SHA256SUMS
sha256sum --strict -c SHA256SUMS
cat SOURCE_SHA SHA256SUMS >> "$GITHUB_STEP_SUMMARY"
