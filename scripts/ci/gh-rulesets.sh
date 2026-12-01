#!/usr/bin/env bash
# Apply repository rulesets. Use --dry-run to preview without GitHub writes.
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

ruleset_payload() {
  local target="$1"
  if [[ "$target" == branch ]]; then
    cat <<'JSON'
{"name":"Protect main branch","target":"branch","enforcement":"active","conditions":{"ref_name":{"include":["refs/heads/main"],"exclude":[]}},"rules":[{"type":"pull_request","parameters":{"required_approving_review_count":0,"dismiss_stale_reviews_on_push":true,"require_code_owner_review":false,"require_last_push_approval":false,"required_review_thread_resolution":true,"allowed_merge_methods":["squash","merge"]}},{"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":true,"do_not_enforce_on_create":false,"required_status_checks":[{"context":"verify (ubuntu-24.04)"},{"context":"verify (windows-latest)"},{"context":"commitlint"},{"context":"security"}]}},{"type":"deletion"},{"type":"non_fast_forward"}],"bypass_actors":[]}
JSON
  else
    cat <<'JSON'
{"name":"Protect version tags","target":"tag","enforcement":"active","conditions":{"ref_name":{"include":["refs/tags/v*"],"exclude":[]}},"rules":[{"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":true,"do_not_enforce_on_create":false,"required_status_checks":[{"context":"verify (ubuntu-24.04)"},{"context":"verify (windows-latest)"},{"context":"commitlint"},{"context":"security"}]}},{"type":"deletion"},{"type":"non_fast_forward"}],"bypass_actors":[]}
JSON
  fi
}

for repo in "${REPOS[@]}"; do
  printf '=== %s ===\n' "$repo"
  if [[ "$DRY_RUN" == true ]]; then
    printf '[DRY-RUN] would apply main and version-tag rulesets\n'
    continue
  fi
  private=$(gh repo view "$repo" --json isPrivate --jq .isPrivate 2>/dev/null || true)
  if [[ "$private" == true ]]; then printf '[SKIP] private repository\n'; continue; fi
  for target in branch tag; do
    payload=$(ruleset_payload "$target")
    name=$(printf '%s' "$payload" | python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])')
    id=$(gh api "repos/$repo/rulesets" --jq ".[] | select(.name==\"$name\") | .id" 2>/dev/null || true)
    if [[ -n "$id" ]]; then
      gh api -X PUT "repos/$repo/rulesets/$id" --input - <<<"$payload" >/dev/null
      printf '[OK] updated %s\n' "$name"
    else
      gh api -X POST "repos/$repo/rulesets" --input - <<<"$payload" >/dev/null
      printf '[OK] created %s\n' "$name"
    fi
  done
done
