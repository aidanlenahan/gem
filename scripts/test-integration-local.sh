#!/usr/bin/env bash
# Run the API integration tests on this machine against throwaway data.
#
# Creates a temporary database and login in the gem-postgres container, builds
# the API into apps/api/dist-ci, starts it on 127.0.0.1:4100 with Redis DB 7,
# seeds, runs the tests, then removes the database, login, uploads and Redis DB 7.
# Never touches gem_prod or gem_staging.
#
#   scripts/test-integration-local.sh                 # all integration tests
#   scripts/test-integration-local.sh polls           # files matching "polls"
set -euo pipefail
cd "$(dirname "$0")/.."

PORT=4100
REDIS_DB=7
PG=gem-postgres
RUN_ID="ci_$(date +%s)_$$"
DB="gem_${RUN_ID}"
ROLE="gem_${RUN_ID}"
PASS="$(openssl rand -hex 24)"
export CALENDAR_WEBHOOK_SECRET="local-webhook-$(openssl rand -hex 12)" # API and tests share it
TMP="$(mktemp -d)"
API_PID=""

psql_admin() { docker exec -i "$PG" psql -U gem -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

cleanup() {
  [[ -n "$API_PID" ]] && kill "$API_PID" 2>/dev/null || true
  psql_admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE);" -c "DROP ROLE IF EXISTS \"$ROLE\";" >/dev/null 2>&1 || true
  docker exec gem-redis redis-cli -n "$REDIS_DB" FLUSHDB >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

if curl -sf -o /dev/null "http://127.0.0.1:$PORT/health"; then
  echo "Something already answers on port $PORT; stop it first." >&2
  exit 1
fi

echo "==> Throwaway database $DB"
psql_admin -c "CREATE ROLE \"$ROLE\" LOGIN PASSWORD '$PASS';" -c "CREATE DATABASE \"$DB\" OWNER \"$ROLE\";"
export DATABASE_URL="postgresql://$ROLE:$PASS@127.0.0.1:5432/$DB"
docker exec gem-redis redis-cli -n "$REDIS_DB" FLUSHDB >/dev/null

echo "==> Migrate and seed"
( cd apps/api
  [[ -d src/generated/prisma ]] || npx prisma generate >/dev/null
  npx prisma migrate deploy >/dev/null
  npx tsx src/scripts/seed.ts >/dev/null )

echo "==> Build API (dist-ci)"
( cd apps/api && npx tsc -p tsconfig.json --outDir dist-ci --tsBuildInfoFile .tsbuildinfo-ci )
rm -rf apps/api/dist-ci/generated && mkdir -p apps/api/dist-ci/generated
cp -r apps/api/src/generated/prisma apps/api/dist-ci/generated/

echo "==> Start API on :$PORT"
mkdir -p "$TMP/uploads"
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test PORT="$PORT" API_HOST=127.0.0.1 \
  DATABASE_URL="$DATABASE_URL" REDIS_URL="redis://127.0.0.1:6379/$REDIS_DB" \
  AUTH_SECRET="local-integration-$(openssl rand -hex 16)" CALENDAR_WEBHOOK_SECRET="$CALENDAR_WEBHOOK_SECRET" \
  WEB_BASE_URL=http://localhost:5173 API_BASE_URL="http://127.0.0.1:$PORT" UPLOAD_DIR="$TMP/uploads" \
  DEV_TOKEN_RATE_LIMIT_MAX=1000 ADMIN_EMAILS=owner@gem.dev \
  node apps/api/dist-ci/server.js > "$TMP/api.log" 2>&1 &
API_PID=$!
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/health" && break; sleep 1; done
if ! curl -sf -o /dev/null "http://127.0.0.1:$PORT/health"; then
  echo "API did not become healthy:" >&2; tail -30 "$TMP/api.log" >&2; exit 1
fi

echo "==> Integration tests"
( cd apps/api && API_BASE_URL="http://127.0.0.1:$PORT" \
  npx vitest run --dir src/__tests__ --testTimeout=30000 "${1:-}${1:+.}integration.test" )
