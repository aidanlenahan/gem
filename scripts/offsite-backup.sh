#!/usr/bin/env bash
# Copies the nightly Postgres dumps and uploaded media to Cloudflare R2 with
# restic (encrypted, deduplicated), then prunes old snapshots.
#
# Config: /etc/gem/backup.env (systemd-style KEY=value, mode 660)
#   RESTIC_REPOSITORY=s3:https://<account_id>.r2.cloudflarestorage.com/gem-backups
#   RESTIC_PASSWORD_FILE=/etc/gem/restic.password
#   AWS_ACCESS_KEY_ID=...        (R2 API token id)
#   AWS_SECRET_ACCESS_KEY=...    (R2 secret)
#
# Restore:  restic -r "$RESTIC_REPOSITORY" restore latest --target /tmp/restore
set -euo pipefail
umask 077

ENV_FILE="/etc/gem/backup.env"
APP_DIR="/var/www/gem"

log() { echo "[$(date -Iseconds)] $*"; }

# shellcheck source=./notify.sh
source "$(dirname "$0")/notify.sh"
NOTIFY_FROM_ADDR="devalert@gem.alenahan.net"
NOTIFY_FROM_NAME="GEM Offsite Backup"
setup_notifications "/etc/gem/gem-api.env" "offsite-backup"

if ! command -v restic >/dev/null 2>&1; then
  log "ERROR: restic is not installed (sudo apt install restic)" >&2
  exit 1
fi
if [[ ! -r "$ENV_FILE" ]]; then
  log "ERROR: $ENV_FILE not found" >&2
  exit 1
fi

# Read only the variables restic needs (the file is not shell syntax).
for key in RESTIC_REPOSITORY RESTIC_PASSWORD_FILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
  val="$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"'"'")"
  [[ -n "$val" ]] || { log "ERROR: $key missing from $ENV_FILE" >&2; exit 1; }
  export "$key=$val"
done
export AWS_DEFAULT_REGION=auto

# First run: create the repository.
if ! restic cat config >/dev/null 2>&1; then
  log "Initialising restic repository"
  restic init
fi

log "Backing up dumps and uploads"
restic backup --tag nightly --host gem \
  "$APP_DIR/backups" "$APP_DIR/uploads"

log "Pruning old snapshots (14 daily, 8 weekly, 12 monthly)"
restic forget --tag nightly --host gem \
  --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune

# Weekly integrity check on a sample of the data.
if [[ "$(date +%u)" == "7" ]]; then
  log "Checking repository (5% sample)"
  restic check --read-data-subset=5%
fi

log "Offsite backup complete"
restic snapshots --latest 1 --compact
