#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 ]]; then
  echo 'Usage: sign-apk.sh INPUT_UNSIGNED_APK OUTPUT_APK' >&2
  exit 2
fi

: "${ANDROID_HOME:?Android SDK is required}"
: "${KEYSTORE_BASE64:?Signing keystore is required}"
: "${KS_PASS:?Keystore password is required}"
: "${KEY_PASS:?Key password is required}"
: "${KEY_ALIAS:?Key alias is required}"
if [[ ! ${EXPECTED_CERT:-} =~ ^[a-fA-F0-9]{64}$ ]]; then
  echo 'Expected signer fingerprint must be a SHA-256 digest.' >&2
  exit 2
fi

input=$1
output=$2
tools="$ANDROID_HOME/build-tools/36.0.0"
umask 077
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
printf '%s' "$KEYSTORE_BASE64" | base64 -d > "$work/key.p12"
"$tools/zipalign" -P 16 -f 4 "$input" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$work/key.p12" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:KS_PASS --key-pass env:KEY_PASS --out "$work/signed.apk" "$work/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs "$work/signed.apk" > "$work/certs.txt"
actual=$(sed -n 's/^Signer #[0-9]* certificate SHA-256 digest: //p' "$work/certs.txt")
if [[ ${actual,,} != "${EXPECTED_CERT,,}" ]]; then
  echo 'APK signer does not match the configured certificate.' >&2
  exit 1
fi
"$tools/zipalign" -c -P 16 4 "$work/signed.apk"
"$tools/aapt" dump badging "$work/signed.apk" > "$work/badging.txt"
grep -F "package: name='ru.isdarkline.mysticego' versionCode=" "$work/badging.txt"
if grep -q '^application-debuggable' "$work/badging.txt"; then
  echo 'Debuggable APK rejected.' >&2
  exit 1
fi

mv -- "$work/signed.apk" "$output"
