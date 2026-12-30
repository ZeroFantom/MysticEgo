#!/usr/bin/env bash
set -euo pipefail
root=$(realpath "$1")
output=$(realpath "$2")
version=$3
products=(AuditDesktop AgentDesktop LocalDesktop CloudDesk)
case ${4:-} in
  '') ;;
  --audit-preview) products=(AuditDesktop) ;;
  *) exit 2 ;;
esac
[[ $version =~ ^v[0-9][A-Za-z0-9._-]{0,80}$ ]]
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
for platform in linux-x64 win-x64; do
  public="$work/public-$platform"
  dev="$work/dev-$platform"
  mkdir -p "$public" "$dev"
  unzip -q "$output/MysticEgo-Desktop-$platform.zip" -d "$public"
  if [[ ${4:-} != --audit-preview ]]; then
    unzip -q "$output/MysticEgo-CloudDesk-$platform.zip" -d "$dev"
  fi
  public="$public/$(basename "$root")"
  dev="$dev/$(basename "$root")"
  if [[ $platform == win-x64 ]]; then
    python3 "$here/windows-integrity.py" "$public"
  fi
  for product in "${products[@]}"; do
    stage=$public
    [[ $product != CloudDesk ]] || stage=$dev
    case "$product" in
      AuditDesktop) linux='./audit-desktop'; win='runtime\electron\electron.exe desktop\station';;
      AgentDesktop) linux='./agent-desktop'; win='runtime\electron\electron.exe desktop\station --agent-desktop';;
      LocalDesktop) linux='./local-desktop'; win='runtime\electron\electron.exe desktop\local';;
      CloudDesk) linux='bash tools/MysticEgo.CloudDesk/run.sh'; win='call tools\MysticEgo.CloudDesk\run-windows.cmd';;
    esac
    # Embed notes for the exact installer tag, including offline first launch.
    python3 - "$root" "$stage" "$version" <<'PY'
import json, pathlib, re, sys
root, stage = map(pathlib.Path, sys.argv[1:3])
tag = sys.argv[3]
match = re.fullmatch(r"v\d+\.\d+\.\d+-beta\.(\d+)-r(\d+(?:\.\d+)*)", tag)
notes = ""
if match:
    source = root / "docs" / "releases" / f"beta{match[1]}-r{match[2]}.md"
    if source.is_file():
        notes = source.read_text(encoding="utf-8")[:12000]
(stage / "desktop" / "release-highlights.json").write_text(json.dumps({"tag": tag, "notes": notes}, ensure_ascii=False), encoding="utf-8")
PY
    win_target='launch.cmd'; win_args=''
    case "$product" in
      AuditDesktop) win_target='AuditDesktop.exe';;
      AgentDesktop) win_target='AuditDesktop.exe'; win_args='--agent-desktop';;
      LocalDesktop) win_target='AuditDesktop.exe'; win_args='--local-desktop';;
    esac
    name="MysticEgo-$product-$platform"
    if [[ $platform == linux-x64 ]]; then
      printf '#!/bin/sh\nset -eu\ncd -- "$(dirname -- "$0")"\nexec %s\n' "$linux" > "$stage/launch.sh"
      chmod 755 "$stage/launch.sh"
      # A user install cannot provision a privileged Chromium helper. Keeping
      # the inert file here masks the administrator-installed system helper.
      test -f "$stage/desktop/electron-sandbox.sh"
      rm -f -- "$stage/runtime/electron-linux/chrome-sandbox"
      tar -czf "$work/payload.tar.gz" -C "$stage" .
      hash=$(sha256sum "$work/payload.tar.gz" | cut -d ' ' -f1)
      # Only interactive personal Audit offers a separate user-level installation.
      # Inject before adding the payload, so the self-extractor counts the actual header.
      template="$here/linux-installer.sh"
      if [[ $product == AuditDesktop ]]; then
        test -s "$here/obsidian-linux.sh"
        grep -Fxq '# @OBSIDIAN_SETUP@' "$template"
        sed -e "/^# @OBSIDIAN_SETUP@$/r $here/obsidian-linux.sh" -e '/^# @OBSIDIAN_SETUP@$/d' "$template" > "$work/audit-header.sh"
        template="$work/audit-header.sh"
      fi
      sed -e "s/@PRODUCT@/$product/g" -e "s/@VERSION@/$version/g" -e "s/@DIGEST@/$hash/g" "$template" > "$output/$name.run"
      bash -n "$output/$name.run"
      cat "$work/payload.tar.gz" >> "$output/$name.run"
      chmod 755 "$output/$name.run"
      bash "$output/$name.run" --check
      rm "$work/payload.tar.gz" "$stage/launch.sh"
    else
      if [[ $product == CloudDesk ]]; then
        printf '@echo off\r\ncd /d "%%~dp0"\r\n%s\r\n' "$win" > "$stage/launch.cmd"
      else
        printf '@echo off\r\ncd /d "%%~dp0"\r\nset "MYSTICEGO_DOTNET=%%~dp0runtime\\win-x64\\dotnet.exe"\r\nstart "" %s\r\n' "$win" > "$stage/launch.cmd"
      fi
      if [[ $win_target == AuditDesktop.exe ]]; then
        test -f "$stage/$win_target"
        printf 'gui-v1\n' > "$stage/launch-gui-v1"
      fi
      sed -e "s|@PRODUCT@|$product|g" -e "s|@VERSION@|$version|g" -e "s|@OBSIDIAN_WINDOWS@|$here/obsidian-windows.ps1|g" -e "s|@SOURCE@|$stage|g" -e "s|@OUTPUT@|$output/$name.exe|g" -e "s|@LAUNCH_TARGET@|$win_target|g" -e "s|@LAUNCH_ARGS@|$win_args|g" "$here/windows-installer.nsi" > "$work/installer.nsi"
      makensis -V2 "$work/installer.nsi"
      test "$(head -c2 "$output/$name.exe")" = MZ
      rm -f "$stage/launch.cmd" "$stage/launch-gui-v1"
    fi
  done
done
