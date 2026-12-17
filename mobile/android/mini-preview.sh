#!/usr/bin/env bash
# Build the isolated launcher only. Does not publish or replace the user's normal APK.
set -euo pipefail
cd "$(dirname "$0")/../.."
sha="$(git rev-parse HEAD)"
[[ -z "${SOURCE_SHA:-}" || "$SOURCE_SHA" == "$sha" ]]
output="${1:?pass an empty output directory}"
mkdir -p "$output"
output=$(realpath "$output")
test -z "$(ls -A "$output")"
node frontend/mini/build.mjs mobile/android/mini/build/generated/miniAssets/mini
node frontend/mini/test.mjs mobile/android/mini/build/generated/miniAssets/mini
cd mobile/android
export ORG_GRADLE_PROJECT_mysticegoMiniVrm=true
mkdir -p mini/build/generated/miniSources
cp app/src/main/java/ru/isdarkline/mysticego/{MysticUi,ChibiWindow,ChibiBounds}.java mini/build/generated/miniSources/
if ! python3 gradle_retry.py :mini:testDebugUnitTest :mini:lintDebug :mini:assembleDebug; then
  report=mini/build/intermediates/lint_intermediate_text_report/debug/lintReportDebug/lint-results-debug.txt
  if test -f "$report"; then cat "$report"; fi
  exit 1
fi
tools="${ANDROID_HOME:?}/build-tools/36.0.0"
apk=mini/build/outputs/apk/debug/mini-debug.apk
"$tools/apksigner" verify --verbose "$apk"
"$tools/aapt" dump badging "$apk" > "$output/manifest.txt"
grep -Fq "package: name='ru.isdarkline.mysticego.debug.minivrm'" "$output/manifest.txt"
grep -Fq "launchable-activity: name='ru.isdarkline.mysticego.MiniVrmActivity'" "$output/manifest.txt"
grep -Fq "name='android.permission.SYSTEM_ALERT_WINDOW'" "$output/manifest.txt"
if grep -Eq "uses-permission[^:]*: name='android.permission\.(INTERNET|RECORD_AUDIO|CAMERA|READ_CONTACTS|CALL_PHONE|READ_SMS|SEND_SMS|ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION|READ_CALL_LOG)'" "$output/manifest.txt"; then
  echo 'Unexpected capability in the offline preview' >&2
  exit 1
fi
for file in index.html mini.js mini.css; do
  unzip -p "$apk" "assets/mini/$file" | cmp - "mini/build/generated/miniAssets/mini/$file"
done
cp "$apk" "$output/MysticEgo-Mini-debug.apk"
cd "$output"
printf '%s\n' "$sha" > SOURCE_SHA
sha256sum MysticEgo-Mini-debug.apk SOURCE_SHA manifest.txt > SHA256SUMS
sha256sum --strict -c SHA256SUMS
cat SOURCE_SHA SHA256SUMS
