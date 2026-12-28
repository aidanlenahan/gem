#!/usr/bin/env bash
# Deploy current branch to the dev environment.
# Dev runs at gem-dev.alenahan.net / api-gem-dev.alenahan.net
# Reads config from /etc/gem/gem-api-dev.env
set -euo pipefail

DEV_ENV_FILE="/etc/gem/gem-api-dev.env"
DEV_API_URL="https://api-gem-dev.alenahan.net"
PAGES_TOKEN_FILE="/etc/gem/cloudflare-pages.token"
PAGES_PROJECT="gem"
PAGES_BRANCH="staging"   # served at gem-dev.alenahan.net (behind Cloudflare Access)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log() { echo "==> $*"; }

# ── Preflight: refuse to deploy anything that is not a clean, checked commit ──
cd "$SCRIPT_DIR/.."
# shellcheck source=preflight.sh
source "$SCRIPT_DIR/preflight.sh"
preflight_clean_tree

# ── 1. Verify env file exists ────────────────────────────────────────────────
if [[ ! -f "$DEV_ENV_FILE" ]]; then
  echo "ERROR: $DEV_ENV_FILE not found."
  echo "Copy infra/gem-api-dev.env.example to $DEV_ENV_FILE and fill in the values."
  exit 1
fi
CF_ACCOUNT_ID="$(preflight_env_value CLOUDFLARE_ACCOUNT_ID "$DEV_ENV_FILE" /etc/gem/gem-api.env)"

# ── 2. Set up email notifications (captures all subsequent output) ───────────
# Fall back to prod env for SMTP if dev env doesn't carry SMTP credentials.
_smtp_env="$DEV_ENV_FILE"
grep -q "^SMTP_HOST=" "$_smtp_env" 2>/dev/null || _smtp_env="/etc/gem/gem-api.env"
# shellcheck source=notify.sh
source "$SCRIPT_DIR/notify.sh"
setup_notifications "$_smtp_env" "Deploy -> Dev (${DEV_API_URL})"

# ── 3. Enable full command tracing ───────────────────────────────────────────
# Every command is echoed (with + prefix) before execution.
# Goes to both the terminal and the email log.
set -x

# ── 4. Print system context ───────────────────────────────────────────────────
log "System context"
date
uname -a
whoami
pwd
node --version 2>/dev/null || true
npm  --version 2>/dev/null || true
git  log --oneline -5

# ── 5. Install dependencies ──────────────────────────────────────────────────
log "Installing dependencies"
# --no-save: install what the lockfile says and never rewrite it. Not `npm ci`,
# which first deletes the node_modules the running API is using.
npm install --no-save

# ── 6. Prisma client → API → web ─────────────────────────────────────────────
# Generate first so the API compiles against the current schema. Each env
# builds into its own dist-dev so a deploy never changes the other env's code.
log "Generating Prisma client"
(cd apps/api && npx prisma generate)

# Typecheck and unit tests must pass before anything is built or restarted.
preflight_checks

log "Building API (dist-dev)"
npm --workspace apps/api run build:dev
mkdir -p apps/api/dist-dev/generated
rm -rf apps/api/dist-dev/generated/prisma
cp -r apps/api/src/generated/prisma apps/api/dist-dev/generated/

log "Building web (targeting $DEV_API_URL)"
_sentry_env="$DEV_ENV_FILE"
grep -q "^SENTRY_DSN=" "$_sentry_env" 2>/dev/null || _sentry_env="/etc/gem/gem-api.env"
VITE_API_BASE_URL="$DEV_API_URL" \
  VITE_SOCKET_URL="$DEV_API_URL" \
  VITE_SENTRY_DSN="$(grep -E '^SENTRY_DSN=' "$_sentry_env" 2>/dev/null | cut -d= -f2- | tr -d '\n\r ' || true)" \
  npm run build:web:dev
# Source maps are not uploaded anywhere; don't serve them publicly.
find apps/web/dist-dev -name '*.map' -type f -delete

# ── 7. Migrations ────────────────────────────────────────────────────────────
# Files can change while the build runs. Check that what was built is still
# exactly the commit now, before the first step that can't be undone: stopping
# after the migrations would leave the old code on the new database.
{ set +x; } 2>/dev/null
preflight_clean_tree
set -x

# Tracing is paused here: DATABASE_URL contains the DB password and would
# otherwise be printed into the emailed deploy log.
log "Running database migrations (dev)"
{ set +x; } 2>/dev/null
_db_url="$(grep -E '^DATABASE_URL=' "$DEV_ENV_FILE" | cut -d= -f2-)"
(cd apps/api && DATABASE_URL="$_db_url" npx prisma migrate deploy)
unset _db_url
set -x

# ── 8. Restart dev services ──────────────────────────────────────────────────
log "Restarting dev API"
sudo systemctl restart gem-api-dev

# ── 9. Wait for API to become healthy ───────────────────────────────────────
{ set +x; } 2>/dev/null
log "Waiting for API to become healthy (up to 120s)..."
_api_healthy=0
for i in $(seq 1 120); do
  if curl -sf "http://127.0.0.1:4001/health" >/dev/null 2>&1; then
    echo "  gem-api-dev  : healthy after ${i}s"
    _api_healthy=1
    break
  fi
  sleep 1
done
if [[ "$_api_healthy" -eq 0 ]]; then
  echo "  gem-api-dev  : FAILED to become healthy after 120s — last journal entries:"
  journalctl -u gem-api-dev --since "60 seconds ago" --no-pager || true
  exit 1
fi
journalctl -u gem-api-dev --since "30 seconds ago" --no-pager || true
set -x

# The unit must run the build this script just made. On 2026-12-11 it was
# found starting apps/api/dist (a stale manual build) while deploys wrote to
# dist-dev, so staging silently ran old code. Fail if that ever happens again.
_pid="$(systemctl show -p MainPID --value gem-api-dev)"
_running="$(realpath "$(tr '\0' '\n' < "/proc/$_pid/cmdline" | sed -n 2p)")"
if [[ "$_running" != "$(realpath apps/api/dist-dev)/server.js" ]]; then
  echo "  gem-api-dev is running $_running, not the dist-dev build this deploy made."
  echo "  Fix ExecStart in the gem-api-dev unit to /var/www/gem/apps/api/dist-dev/server.js."
  exit 1
fi
log "gem-api-dev runs $_running"

# Publish the staging web build to the Pages "staging" branch. Tracing is
# paused so the token never reaches the emailed deploy log.
log "Publishing web to Cloudflare Pages (branch: $PAGES_BRANCH)"
{ set +x; } 2>/dev/null
CLOUDFLARE_API_TOKEN="$(cat "$PAGES_TOKEN_FILE")" CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT_ID" \
  npx wrangler pages deploy apps/web/dist-dev --project-name "$PAGES_PROJECT" --branch "$PAGES_BRANCH" \
  --commit-hash "$(git rev-parse HEAD)" --commit-message "$(git log -1 --format=%s)"
set -x

# Browser smoke tests run on GitHub, not here (they would load the prod box).
_sha="$(git rev-parse HEAD)"
if command -v gh >/dev/null 2>&1 && git branch -r --contains "$_sha" 2>/dev/null | grep -q 'origin/'; then
  gh workflow run staging-smoke.yml -f ref="$_sha" >/dev/null 2>&1 \
    && log "Started staging smoke tests on GitHub for ${_sha:0:7} (Actions → Staging smoke tests)" \
    || log "Could not start staging smoke tests (gh); run them from the Actions tab"
else
  log "Commit not on GitHub; skipping staging smoke tests"
fi
log "Done — dev environment live at https://gem-dev.alenahan.net"
