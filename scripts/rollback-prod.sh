#!/usr/bin/env bash
# Roll production back one release.
#
#   scripts/rollback-prod.sh            # list what's available
#   scripts/rollback-prod.sh web        # previous Cloudflare Pages deploy
#   scripts/rollback-prod.sh api        # previous API build (apps/api/releases)
#   scripts/rollback-prod.sh both
#
# Database migrations are NOT reversed. If the release you are leaving added a
# migration, check that the older API still works against the newer schema.
set -euo pipefail
cd "$(dirname "$0")/.."

# shellcheck source=preflight.sh
source scripts/preflight.sh
CF_ACCOUNT_ID="$(preflight_env_value CLOUDFLARE_ACCOUNT_ID /etc/gem/gem-api.env)"
PAGES_PROJECT="gem"
TOKEN_FILE="/etc/gem/cloudflare-pages.token"
API="https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/pages/projects/$PAGES_PROJECT"

log() { echo "==> $*"; }
cf() { curl -sS --fail-with-body -H "Authorization: Bearer $(cat "$TOKEN_FILE")" "$@"; }

# Saved API builds, newest first. By the date in the name, not the folder's time,
# which cp -a copies from the build. Builds that were rolled back (failed-*) are left out.
releases() {
  find apps/api/releases -mindepth 1 -maxdepth 1 -name '2*' 2>/dev/null | sort -r || true
}

list() {
  echo "Web (Cloudflare Pages, production):"
  cf "$API/deployments?env=production&per_page=5" |
    jq -r '.result[] | "  \(.id[0:8])  \(.created_on[0:16])  \(.deployment_trigger.metadata.commit_hash[0:7] // "-")  \(.deployment_trigger.metadata.commit_message // "")"'
  echo "API (apps/api/releases, newest first):"
  local saved
  saved="$(releases)"
  if [[ -n "$saved" ]]; then sed 's|.*/|  |' <<< "$saved"; else echo "  none yet"; fi
  echo "  live: $(cat apps/api/dist-prod/.release 2>/dev/null || echo unknown)"
}

rollback_web() {
  local prev
  prev="$(cf "$API/deployments?env=production&per_page=2" | jq -r '.result[1].id // empty')"
  [[ -n "$prev" ]] || { echo "No earlier Pages deployment to roll back to." >&2; exit 1; }
  log "Rolling web back to Pages deployment ${prev:0:8}"
  cf -X POST "$API/deployments/$prev/rollback" | jq -r '"  now live: \(.result.id[0:8]) \(.result.url)"'
}

rollback_api() {
  local rel
  rel="$(releases | head -n 1)"
  [[ -n "$rel" ]] || { echo "No saved API release in apps/api/releases." >&2; exit 1; }
  log "Restoring API build from $rel"
  local failed="apps/api/releases/failed-$(date +%Y%m%d-%H%M%S)-$(cat apps/api/dist-prod/.release 2>/dev/null || echo unknown)"
  mv apps/api/dist-prod "$failed"
  mv "$rel" apps/api/dist-prod
  sudo systemctl restart gem-api
  for _ in $(seq 1 30); do
    curl -sf http://127.0.0.1:4000/health >/dev/null && { log "API healthy on $(cat apps/api/dist-prod/.release 2>/dev/null)"; return; }
    sleep 1
  done
  echo "API did not become healthy; check: journalctl -u gem-api -n 50" >&2
  exit 1
}

case "${1:-}" in
  web) rollback_web ;;
  api) rollback_api ;;
  both) rollback_api; rollback_web ;;
  *) list ;;
esac
