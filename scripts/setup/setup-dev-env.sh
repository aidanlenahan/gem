#!/usr/bin/env bash
# One-time setup for the dev environment. Run this once as a user with sudo.
# After this, deploy-dev.sh handles all future deploys.
set -euo pipefail

log() { echo "==> $*"; }

# ── 1. Install systemd services ──────────────────────────────────────────────
# The staging web app is served by Cloudflare Pages (branch "staging"); only
# the API runs here.
log "Installing the staging API service..."
sudo cp /var/www/gem/infra/systemd/gem-api.dev.service /etc/systemd/system/gem-api-dev.service
sudo systemctl daemon-reload
log "Service registered: gem-api-dev"

# ── 2. Run initial migrations on gem_staging ─────────────────────────────────
log "Running initial migrations on gem_staging..."
cd /var/www/gem/apps/api
DATABASE_URL="$(grep -E '^DATABASE_URL=' /etc/gem/gem-api-dev.env | cut -d= -f2-)" \
  npx prisma migrate deploy
cd /var/www/gem

log ""
log "Setup complete! Next steps:"
log "  1. Add gem-dev.alenahan.net and api-gem-dev.alenahan.net to your"
log "     Cloudflare tunnel config (see infra/cloudflared/gem-dev.config.example.yml)"
log "  2. Run: ./scripts/deploy-dev.sh"
log "  3. To stop staging when done: sudo systemctl stop gem-api-dev"
