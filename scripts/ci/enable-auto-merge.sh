#!/usr/bin/env bash
# Enable auto-merge and branch cleanup. Use --dry-run to preview without writes.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DRY_RUN=false
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=true
[[ -z "${1:-}" || "$DRY_RUN" == true ]] || { printf 'Usage: %s [--dry-run]\n' "$0" >&2; exit 2; }

mapfile -t REPOS < <(python3 - "$ROOT/workspace.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as stream:
    for repo in json.load(stream)["repositories"]:
        print(repo["github"])
PY
)
for repo in "${REPOS[@]}"; do
  if [[ "$DRY_RUN" == true ]]; then
    printf '[DRY-RUN] would enable auto-merge and branch cleanup for %s\n' "$repo"
  elif gh api -X PATCH "repos/$repo" -f allow_auto_merge=true -f delete_branch_on_merge=true -f allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false >/dev/null; then
    printf '[OK] %s\n' "$repo"
  else
    printf '[FAIL] %s\n' "$repo" >&2
    exit 1
  fi
done
