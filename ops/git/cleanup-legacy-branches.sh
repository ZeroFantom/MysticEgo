#!/usr/bin/env bash
set -euo pipefail
umask 077
mode="${1:---dry-run}"
case "$mode" in --dry-run|--apply) ;; *) echo "Usage: $0 [--dry-run|--apply]" >&2; exit 2;; esac
repo="ZeroFantom/MysticEgo"
url="$(git remote get-url origin)"
case "$url" in
  https://github.com/ZeroFantom/MysticEgo|https://github.com/ZeroFantom/MysticEgo.git|git@github.com:ZeroFantom/MysticEgo.git|ssh://git@github.com/ZeroFantom/MysticEgo.git) ;;
  *) echo "Unexpected origin; refusing cleanup." >&2; exit 1;;
esac
keep=(main development/core-security development/infrastructure development/clients development/assistant development/social-media development/avatar-creator development/payments development/world development/design-assets)
is_keep(){ local b; for b in "${keep[@]}"; do [[ "$1" == "$b" ]] && return 0; done; return 1; }
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
git init --bare -q "$work/repo"
git -C "$work/repo" remote add origin "$url"
git -C "$work/repo" fetch --no-tags origin '+refs/heads/*:refs/heads/*'
for b in "${keep[@]}"; do
  git -C "$work/repo" show-ref --verify --quiet "refs/heads/$b" || { echo "Missing permanent branch: $b" >&2; exit 1; }
done
git -C "$work/repo" for-each-ref --format='%(objectname) %(refname:strip=2)' refs/heads > "$work/all"
: > "$work/delete"
while read -r sha b; do
  if ! is_keep "$b"; then
    if git -C "$work/repo" merge-base --is-ancestor "$sha" refs/heads/main; then status=merged; else status=not-in-main; fi
    printf '%s %s %s\n' "$sha" "$b" "$status" >> "$work/delete"
  fi
done < "$work/all"
echo "Legacy branches (SHA, name, ancestry):"
cat "$work/delete"
echo "Count: $(wc -l < "$work/delete")"
[[ "$mode" == --apply ]] || { echo "Dry run: no remote changes."; exit 0; }
command -v gh >/dev/null || { echo "GitHub CLI (gh) required for settings and PR checks." >&2; exit 1; }
gh auth status --hostname github.com >/dev/null
open="$(gh pr list --repo "$repo" --state open --limit 1000 --json number --jq '.[].number')"
[[ -z "$open" ]] || { echo "Open PRs exist; review them before cleanup: $open" >&2; exit 1; }
backup_root="${MYSTICEGO_BACKUP_DIR:-$HOME/mysticego-branch-backups}"
mkdir -p -- "$backup_root"
backup="$(mktemp -d "$backup_root/cleanup-XXXXXXXX")"
cp "$work/all" "$backup/all-branches.txt"
cp "$work/delete" "$backup/legacy-branches.txt"
git -C "$work/repo" bundle create "$backup/branches.bundle" --branches
git -C "$work/repo" bundle verify "$backup/branches.bundle"
git bundle list-heads "$backup/branches.bundle" > "$backup/bundle-heads.txt"
while read -r sha b; do
  grep -Fxq "$sha refs/heads/$b" "$backup/bundle-heads.txt" || { echo "Backup missing $b" >&2; exit 1; }
done < "$work/all"
echo "Verified backup: $backup"
gh repo edit "$repo" --delete-branch-on-merge=false
[[ "$(gh api "repos/$repo" --jq .delete_branch_on_merge)" == false ]] || { echo "Auto-delete not disabled" >&2; exit 1; }
# Abort if remote heads changed since backup; per-branch leases also guard concurrent updates.
git -C "$work/repo" ls-remote --heads origin | awk '{sub(/^refs\/heads\//,"",$2); print $1 " " $2}' | LC_ALL=C sort > "$work/current"
LC_ALL=C sort "$work/all" > "$work/saved"
cmp -s "$work/current" "$work/saved" || { echo "Remote branches changed; rerun cleanup." >&2; exit 1; }
while read -r sha b status; do
  is_keep "$b" && { echo "Protected branch in deletion list" >&2; exit 1; }
  git -C "$work/repo" push --force-with-lease="refs/heads/$b:$sha" origin ":refs/heads/$b"
  printf '%s %s\n' "$sha" "$b" >> "$backup/deleted.txt"
done < "$work/delete"
echo "Remaining remote branches:"
git -C "$work/repo" ls-remote --heads origin
echo "Backup retained at $backup; keep private. To restore a branch: git fetch PATH/branches.bundle refs/heads/OLD:refs/heads/RESTORED"
