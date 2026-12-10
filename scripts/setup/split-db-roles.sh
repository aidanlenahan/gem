#!/usr/bin/env bash
# One-time: give prod and staging their own Postgres logins and rename the
# prod database from gem_dev to gem_prod.
#
# Before: both apps connect as the superuser "gem"; prod data lives in
#         "gem_dev", which local seed/integration-test defaults also point at.
# After:  gem_prod     owned by gem_prod_app     (no superuser)
#         gem_staging  owned by gem_staging_app  (no superuser)
#         each role can connect only to its own database.
#         /etc/gem/gem-api.env and gem-api-dev.env point at the new roles.
#
# Usage:
#   scripts/setup/split-db-roles.sh rehearse   # dry run on a throwaway copy of staging
#   scripts/setup/split-db-roles.sh apply      # real run; stop gem-api and gem-api-dev first
set -euo pipefail
umask 077

MODE="${1:-}"
CONTAINER="gem-postgres"
PROD_ENV="/etc/gem/gem-api.env"
STAGING_ENV="/etc/gem/gem-api-dev.env"

log() { echo "==> $*"; }
psql_admin() { docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U gem -d "${1:-postgres}" -Atq; }

new_password() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32; }

ensure_role() { # role password
  psql_admin postgres <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$1') THEN
    CREATE ROLE $1 LOGIN PASSWORD '$2' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE $1 WITH LOGIN PASSWORD '$2' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END \$\$;
SQL
}

hand_over() { # database role
  local db="$1" role="$2"
  log "Handing $db to $role"
  psql_admin postgres <<SQL
ALTER DATABASE $db OWNER TO $role;
REVOKE CONNECT, TEMPORARY ON DATABASE $db FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE $db TO $role;
SQL
  # REASSIGN OWNED can't touch the bootstrap superuser's objects, so alter each one.
  psql_admin "$db" <<SQL
ALTER SCHEMA public OWNER TO $role;
DO \$\$ DECLARE r record; BEGIN
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S','f')
             AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a','i')))
  LOOP
    EXECUTE format('ALTER %s public.%I OWNER TO $role',
      CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE'
                     WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END, r.relname);
  END LOOP;
  FOR r IN SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
           WHERE n.nspname = 'public' AND t.typtype IN ('e','d','c')
             AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.reltype = t.oid)
  LOOP
    EXECUTE format('ALTER TYPE public.%I OWNER TO $role', r.typname);
  END LOOP;
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public'
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO $role', r.sig);
  END LOOP;
END \$\$;
SQL
  local left
  left="$(psql_admin "$db" <<'SQL'
SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND pg_get_userbyid(c.relowner) = 'gem';
SQL
)"
  [[ "$left" == "0" ]] || { echo "ERROR: $left objects in $db still owned by gem" >&2; exit 1; }
}

set_url() { # env-file role password database
  local file="$1"
  cp -p "$file" "$file.bak-$(date +%Y%m%d-%H%M%S)"
  local url="postgresql://$2:$3@localhost:5432/$4"
  python3 - "$file" "$url" <<'PY'
import re, sys
p, url = sys.argv[1], sys.argv[2]
s = open(p).read()
s, n = re.subn(r'(?m)^DATABASE_URL=.*$', 'DATABASE_URL=' + url, s)
assert n == 1, f"expected one DATABASE_URL in {p}, found {n}"
open(p, 'w').write(s)
PY
}

check_login() { # role password database
  docker exec -e PGPASSWORD="$2" "$CONTAINER" psql -h 127.0.0.1 -U "$1" -d "$3" -Atqc \
    "SELECT current_user || ' -> ' || current_database() || ': ' || count(*) || ' tables' FROM pg_tables WHERE schemaname='public'"
}

case "$MODE" in
  rehearse)
    log "Rehearsal on a copy of gem_staging"
    psql_admin postgres <<'SQL'
DROP DATABASE IF EXISTS gem_rehearsal;
CREATE DATABASE gem_rehearsal TEMPLATE gem_staging;
SQL
    pw="$(new_password)"
    ensure_role gem_rehearsal_app "$pw"
    hand_over gem_rehearsal gem_rehearsal_app
    check_login gem_rehearsal_app "$pw" gem_rehearsal
    log "Running prisma migrate status as the new role"
    (cd "$(dirname "$0")/../../apps/api" && DATABASE_URL="postgresql://gem_rehearsal_app:$pw@localhost:5432/gem_rehearsal" npx prisma migrate status)
    log "Cleaning up rehearsal"
    psql_admin postgres <<'SQL'
DROP DATABASE gem_rehearsal;
DROP ROLE gem_rehearsal_app;
SQL
    log "Rehearsal passed"
    ;;
  apply)
    busy="$(psql_admin postgres <<'SQL'
SELECT count(*) FROM pg_stat_activity WHERE datname IN ('gem_dev','gem_staging') AND pid <> pg_backend_pid();
SQL
)"
    if [[ "$busy" != "0" ]]; then
      echo "ERROR: $busy open connections to gem_dev/gem_staging. Stop gem-api and gem-api-dev first:" >&2
      echo "  sudo systemctl stop gem-api gem-api-dev" >&2
      exit 1
    fi
    if psql_admin postgres <<<"SELECT 1 FROM pg_database WHERE datname='gem_dev'" | grep -q 1; then
      log "Renaming gem_dev -> gem_prod"
      psql_admin postgres <<<"ALTER DATABASE gem_dev RENAME TO gem_prod;"
    fi
    prod_pw="$(new_password)"; staging_pw="$(new_password)"
    ensure_role gem_prod_app "$prod_pw"
    ensure_role gem_staging_app "$staging_pw"
    hand_over gem_prod gem_prod_app
    hand_over gem_staging gem_staging_app
    set_url "$PROD_ENV" gem_prod_app "$prod_pw" gem_prod
    set_url "$STAGING_ENV" gem_staging_app "$staging_pw" gem_staging
    check_login gem_prod_app "$prod_pw" gem_prod
    check_login gem_staging_app "$staging_pw" gem_staging
    log "Done. Start the services again: sudo systemctl start gem-api"
    ;;
  *)
    echo "usage: $0 rehearse|apply" >&2
    exit 2
    ;;
esac
