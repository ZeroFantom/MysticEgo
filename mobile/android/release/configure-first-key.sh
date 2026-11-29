#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
unset GH_DEBUG

repo=github.com/ZeroFantom/MysticEgo
environment=android-release
alias=mysticego-release
directory="${XDG_DATA_HOME:-$HOME/.local/share}/mysticego/android-signing"
keystore="$directory/release.p12"
names=(ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_PASSWORD ANDROID_KEY_ALIAS ANDROID_CERT_SHA256)

# Refuse to generate anything until the operator can manage this environment.
existing=$(gh secret list --repo "$repo" --env "$environment" --json name --jq '.[].name')
has_secret() { grep -Fxq -- "$1" <<< "$existing"; }
missing=()
for name in "${names[@]}"; do
  if ! has_secret "$name"; then missing+=("$name"); fi
done
if (( ${#missing[@]} == 0 )); then
  printf 'The five signing secrets already exist in %s.\n' "$environment"
  exit 0
fi
if [[ ! -f "$keystore" ]] && (( ${#missing[@]} != ${#names[@]} )); then
  echo 'Signing is partially configured. Restore the original local keystore before continuing.' >&2
  exit 1
fi

command -v keytool >/dev/null || { echo 'Install a JDK with keytool first.' >&2; exit 1; }
read -rsp 'Password for the Android signing keystore: ' MYSTIC_ANDROID_STORE_PASSWORD
printf '\n'
[[ -n "$MYSTIC_ANDROID_STORE_PASSWORD" ]] || { echo 'Enter a password.' >&2; exit 1; }
if [[ ! -f "$keystore" ]]; then
  read -rsp 'Repeat the password: ' confirmation
  printf '\n'
  [[ "$confirmation" == "$MYSTIC_ANDROID_STORE_PASSWORD" ]] || { echo 'Passwords differ.' >&2; exit 1; }
  unset confirmation
  mkdir -p -- "$directory"
  stage=$(mktemp -d "$directory/.key.XXXXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  # PKCS12 uses the same password for the store and the private key.
  MYSTIC_ANDROID_STORE_PASSWORD="$MYSTIC_ANDROID_STORE_PASSWORD" keytool -genkeypair -storetype PKCS12 -keystore "$stage/release.p12" \
    -storepass:env MYSTIC_ANDROID_STORE_PASSWORD -keypass:env MYSTIC_ANDROID_STORE_PASSWORD \
    -alias "$alias" -dname 'CN=MysticEgo Mobile' -keyalg RSA -keysize 3072 -validity 10000
  ln -- "$stage/release.p12" "$keystore"
fi

fingerprint=$(MYSTIC_ANDROID_STORE_PASSWORD="$MYSTIC_ANDROID_STORE_PASSWORD" keytool -exportcert -keystore "$keystore" -storepass:env MYSTIC_ANDROID_STORE_PASSWORD -alias "$alias" |
  sha256sum | cut -d' ' -f1)
[[ "$fingerprint" =~ ^[a-f0-9]{64}$ ]]
printf 'Encrypted keystore: %s\n' "$keystore"
printf 'Keep an offline backup of this file and store its password separately.\n'

# Never print a secret or pass one as a command-line argument.
for name in "${missing[@]}"; do
  case "$name" in
    ANDROID_KEYSTORE_BASE64) base64 < "$keystore" | tr -d '\r\n' ;;
    ANDROID_KEYSTORE_PASSWORD|ANDROID_KEY_PASSWORD) printf '%s' "$MYSTIC_ANDROID_STORE_PASSWORD" ;;
    ANDROID_KEY_ALIAS) printf '%s' "$alias" ;;
    ANDROID_CERT_SHA256) printf '%s' "$fingerprint" ;;
  esac | gh secret set "$name" --repo "$repo" --env "$environment"
done
unset MYSTIC_ANDROID_STORE_PASSWORD
existing=$(gh secret list --repo "$repo" --env "$environment" --json name --jq '.[].name')
for name in "${names[@]}"; do
  has_secret "$name" || { printf 'Could not verify secret %s.\n' "$name" >&2; exit 1; }
done
printf 'All five signing secrets are configured in %s.\n' "$environment"
