#!/usr/bin/env bash
# Build the embedded stage from the reviewed Mini revision until #350 lands.
set -euo pipefail
cd "$(dirname "$0")/../.."
source_sha=0d362f8a46957b23b331e1270ccf518021c9ab4a
target=mobile/android/app/build/generated/miniAssets/mini
if ! git cat-file -e "$source_sha^{commit}" 2>/dev/null; then
    echo "Missing Mini revision. Fetch refs/pull/350/head from ZeroFantom/MysticEgo first." >&2
    exit 1
fi
test -d frontend/node_modules/esbuild
git show "$source_sha:frontend/package-lock.json" | cmp - frontend/package-lock.json
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
git archive "$source_sha" frontend/mini frontend/packages/ui/src/avatar | tar -xf - -C "$tmp"
ln -s "$PWD/frontend/node_modules" "$tmp/frontend/node_modules"
node "$tmp/frontend/mini/build.mjs" "$tmp/mini"
if [[ "${1:-}" == "--check" ]]; then
    test -d frontend/visual/node_modules/playwright
    ln -s "$PWD/frontend/visual" "$tmp/frontend/visual"
    node "$tmp/frontend/mini/test.mjs" "$tmp/mini"
fi
mkdir -p "$target"
for file in index.html mini.css mini.js; do
    test -s "$tmp/mini/$file"
    install -m 0644 "$tmp/mini/$file" "$target/$file"
done
printf '%s\n' "$source_sha" > "$target/../source-revision.txt"
