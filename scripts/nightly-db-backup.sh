#!/usr/bin/env bash
# Dumps the production database to backups/ and keeps the newest 14.
# Emails the log only when something goes wrong.
#
# To run it every night (replaces the entry in the user crontab):
#   sudo cp infra/systemd/gem-db-backup.* /etc/systemd/system/
#   sudo systemctl enable --now gem-db-backup.timer
#   crontab -e        # delete the old pg_dump line
#
# Restore into an empty database:
#   gunzip -c backups/gem_prod-<date>.sql.gz | docker exec -i gem-postgres psql -U gem -d <database>
set -euo pipefail
umask 077

DB="${GEM_BACKUP_DB:-gem_prod}"
CONTAINER="${GEM_PG_CONTAINER:-gem-postgres}"
DIR="${GEM_BACKUP_DIR:-/var/www/gem/backups}"
KEEP=14

# shellcheck source=notify.sh
source "$(dirname "$0")/notify.sh"
setup_notifications "/etc/gem/gem-api.env" "nightly-db-backup"

mkdir -p "$DIR"
file="$DIR/$DB-$(date +%Y%m%d-%H%M%S).sql.gz"
trap 'rm -f "$file.part"' ERR

echo "Dumping $DB to $file"
docker exec "$CONTAINER" pg_dump -U gem -d "$DB" --no-owner --no-privileges | gzip > "$file.part"

# pg_dump ends a complete dump with this line; a cut-off one doesn't have it.
if ! gunzip -c "$file.part" | tail -n 5 | grep -q "PostgreSQL database dump complete"; then
  rm -f "$file.part"
  echo "ERROR: the dump is incomplete" >&2
  exit 1
fi
mv "$file.part" "$file"

# Only files this script made, newest first
find "$DIR" -maxdepth 1 -name "$DB-*.sql.gz" -printf '%T@ %p\n' | sort -rn | tail -n +$((KEEP + 1)) | cut -d' ' -f2- |
  while IFS= read -r old; do rm -f -- "$old"; done

echo "Done: $(du -h "$file" | cut -f1)"
NOTIFY_SEND=0
