#!/usr/bin/env bash
# Deploy current branch to production.
# Prod runs at gem.alenahan.net / api-gem.alenahan.net
# Reads config from /etc/gem/gem-api.env
set -euo pipefail

PROD_ENV_FILE="/etc/gem/gem-api.env"
PAGES_TOKEN_FILE="/etc/gem/cloudflare-pages.token"
PAGES_PROJECT="gem"
PROD_API_URL="https://api-gem.alenahan.net"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log() { echo "==> $*"; }

# ── Preflight: refuse to deploy anything that is not a clean, checked commit ──
cd "$SCRIPT_DIR/.."
# shellcheck source=preflight.sh
source "$SCRIPT_DIR/preflight.sh"
preflight_clean_tree
preflight_pushed

# ── 1. Verify env file exists ────────────────────────────────────────────────
if [[ ! -f "$PROD_ENV_FILE" ]]; then
  echo "ERROR: $PROD_ENV_FILE not found."
  exit 1
fi
CF_ACCOUNT_ID="$(preflight_env_value CLOUDFLARE_ACCOUNT_ID "$PROD_ENV_FILE")"

# ── 2. Confirm ───────────────────────────────────────────────────────────────
echo ""
echo "  ┌─────────────────────────────────────────┐"
echo "  │  Deploying to PRODUCTION                │"
echo "  │  gem.alenahan.net                       │"
echo "  └─────────────────────────────────────────┘"
echo ""
if [[ "${1:-}" == "--yes" ]]; then
  confirm=y
else
  read -r -p "Continue? [y/N] " confirm
fi
if [[ "${confirm,,}" != "y" ]]; then
  echo "Aborted."
  exit 0
fi

# ── 3. Set up email notifications (captures all subsequent output) ───────────
# shellcheck source=notify.sh
source "$SCRIPT_DIR/notify.sh"
setup_notifications "$PROD_ENV_FILE" "Deploy -> Production (${PROD_API_URL})"

# ── 4. Enable full command tracing ───────────────────────────────────────────
set -x

# ── 5. Print system context ───────────────────────────────────────────────────
log "System context"
date
uname -a
whoami
pwd
node --version 2>/dev/null || true
npm  --version 2>/dev/null || true
git  log --oneline -5

# ── 6. Install dependencies ──────────────────────────────────────────────────
log "Installing dependencies"
# --no-save: install what the lockfile says and never rewrite it. Not `npm ci`,
# which first deletes the node_modules the running API is using.
npm install --no-save

# ── 7. Prisma client → API → web ─────────────────────────────────────────────
# Generate first so the API compiles against the current schema. Each env
# builds into its own dist-prod so a deploy never changes the other env's code.
log "Generating Prisma client"
(cd apps/api && npx prisma generate)

# Typecheck and unit tests must pass before anything is built or restarted.
preflight_checks

# Keep the outgoing API build so scripts/rollback-prod.sh can restore it.
if [[ -f apps/api/dist-prod/server.js ]]; then
  _rel="apps/api/releases/$(date +%Y%m%d-%H%M%S)-$(cat apps/api/dist-prod/.release 2>/dev/null || echo unknown)"
  mkdir -p apps/api/releases && cp -a apps/api/dist-prod "$_rel"
  # Keep the last 5. Sort by the date in the name: cp -a copies the folder's time,
  # which stays the same between builds.
  find apps/api/releases -mindepth 1 -maxdepth 1 -name '2*' | sort -r | tail -n +6 | xargs -r rm -rf
  find apps/api/releases -mindepth 1 -maxdepth 1 -name 'failed-*' | sort -r | tail -n +3 | xargs -r rm -rf
  log "Saved previous API build to $_rel"
fi
log "Building API (dist-prod)"
npm --workspace apps/api run build:prod
mkdir -p apps/api/dist-prod/generated
rm -rf apps/api/dist-prod/generated/prisma
cp -r apps/api/src/generated/prisma apps/api/dist-prod/generated/
git rev-parse --short HEAD > apps/api/dist-prod/.release

log "Building web (targeting $PROD_API_URL)"
VITE_API_BASE_URL="$PROD_API_URL" \
  VITE_SOCKET_URL="$PROD_API_URL" \
  VITE_SENTRY_DSN="$(grep -E '^SENTRY_DSN=' "$PROD_ENV_FILE" | cut -d= -f2- | tr -d '\n\r ')" \
  npm run build:web:prod
# Source maps are not uploaded anywhere; don't serve them publicly.
find apps/web/dist-prod -name '*.map' -type f -delete

# ── 8. Migrations ────────────────────────────────────────────────────────────
# Files can change while the build runs. Check that what was built is still
# exactly the commit now, before the first step that can't be undone: stopping
# after the migrations would leave the old code on the new database.
{ set +x; } 2>/dev/null
preflight_clean_tree
set -x

# Tracing is paused here: DATABASE_URL contains the DB password and would
# otherwise be printed into the emailed deploy log.
log "Running database migrations (prod)"
{ set +x; } 2>/dev/null
_db_url="$(grep -E '^DATABASE_URL=' "$PROD_ENV_FILE" | cut -d= -f2-)"
(cd apps/api && DATABASE_URL="$_db_url" npx prisma migrate deploy)
unset _db_url
set -x

# ── 9. Restart prod services ─────────────────────────────────────────────────
log "Restarting prod API"
sudo systemctl restart gem-api

# ── 10. Wait for API to become healthy ────────────────────────────────────────
{ set +x; } 2>/dev/null
log "Waiting for API to become healthy (up to 120s)..."
_api_healthy=0
for i in $(seq 1 120); do
  if curl -sf "http://127.0.0.1:4000/health" >/dev/null 2>&1; then
    echo "  gem-api  : healthy after ${i}s"
    _api_healthy=1
    break
  fi
  sleep 1
done
if [[ "$_api_healthy" -eq 0 ]]; then
  echo "  gem-api  : FAILED to become healthy after 120s — last journal entries:"
  journalctl -u gem-api --since "60 seconds ago" --no-pager || true
  exit 1
fi

# ── 11. Publish the web build to Cloudflare Pages ────────────────────────────
# After the API is healthy, so new web code never calls an API that isn't live.
# Tracing is paused: the token must not reach the emailed deploy log.
log "Publishing web to Cloudflare Pages (project: $PAGES_PROJECT)"
{ set +x; } 2>/dev/null
CLOUDFLARE_API_TOKEN="$(cat "$PAGES_TOKEN_FILE")" CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT_ID" \
  npx wrangler pages deploy apps/web/dist-prod --project-name "$PAGES_PROJECT" --branch main \
  --commit-hash "$(git rev-parse HEAD)" --commit-message "$(git log -1 --format=%s)"
set -x
journalctl -u gem-api --since "30 seconds ago" --no-pager || true
set -x

log "Done — production live at https://gem.alenahan.net"
