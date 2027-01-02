# GEM Tech Stack

## Architecture
- Frontend: React + TypeScript + Vite (single app powering web + PWA shell)
- Backend API: Node.js + TypeScript + Fastify
- Realtime: Socket.IO for chat and live event updates
- Database: PostgreSQL (primary relational store)
- Cache/queues: Redis (presence, rate limits, background jobs)
- File storage: local disk on the API server, served from `/uploads/*` ([why](docs/decisions/002-media-on-local-disk.md)). `@aws-sdk/client-s3` remains only for files from the old setup.

## Frontend
- React 19 + TypeScript
- Vite for fast builds/dev server
- React Router v7 for app navigation
- TanStack Query for server-state caching and sync
- Zustand for lightweight client UI state
- Tailwind CSS v4 (via `@tailwindcss/postcss` + `postcss.config.js`)

## PWA and Notifications
- Service worker + manifest via Workbox/Vite PWA plugin
- Web Push with VAPID keys (`web-push` package)
- Notification preference center in app (push/email toggles by type/tag)

## Backend
- Fastify for HTTP API
- `@fastify/jwt` for token auth, `@fastify/cors`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/cookie`, `@fastify/compress`, `@fastify/multipart`
- Zod for request/response schema validation
- Socket.IO namespaces/rooms for event chat + tag channels
- BullMQ (Redis-backed) for async jobs (email sends, notification fanout)
- ioredis as the Redis client
- `exifr` for reading camera info from uploaded images (never GPS)
- `sharp` for resizing and re-encoding uploads, which strips their metadata

## Data and Persistence
- PostgreSQL + Prisma ORM (using `@prisma/adapter-pg` driver adapter with `pg`)
- Core tables: users, groups, memberships, events, event_invites, rsvps, channels, messages, tags, user_tag_prefs, media_assets, notification_subscriptions, notification_events, password_reset_tokens, beta_codes, audit_logs, event_ratings, media_asset_likes, user_mutes, user_notification_preferences, message_reactions, channel_subscriptions
- Redis for ephemeral presence/session helpers and queue transport

## Authentication and Authorization
- Auth: custom email/password registration + OTP email codes (no external auth service)
- Authorization: role-based access (owner/admin/member) at group and channel level

## Calendar Integration
- Per-membership secret `calendarToken` for private ICS feed URLs
- Google Calendar deep-links for one-click add
- ICS feed served directly from the API (no external library)

## Email
- Outbound: Cloudflare Email Sending (REST API, `fetch` from `mailer.ts`) when `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_EMAIL_API_TOKEN` are set
  - Sender subdomain `gem.alenahan.net` onboarded in Cloudflare (SPF/DKIM/DMARC managed by Cloudflare)
  - `noreply@gem.alenahan.net` (app mail), `devalert@gem.alenahan.net` (alerts); replies go to `help@`
- Fallback: Nodemailer via direct SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`) when the Cloudflare vars are unset
- Inbound: Cloudflare Email Routing — `help@gem.alenahan.net` → `gem-help-forwarder` Email Worker (`infra/email-worker/`) → forwards to the addresses in its `FORWARD_TO` var
- Inline HTML templates — no external template dependency

## DevOps and Hosting
- Web app: static build on Cloudflare Pages, project `gem` (`gem-3iw.pages.dev`). Branch `main` serves `gem.alenahan.net`; branch `staging` serves `gem-dev.alenahan.net`. Pages security and cache headers live in `apps/web/public/_headers`. Staging and every `*.gem-3iw.pages.dev` preview URL sit behind the `gem-dev` Cloudflare Access app.
- API: self-hosted on a VPS via systemd (`gem-api` on :4000, `gem-api-dev` on :4001), reached through the `gem-prod` Cloudflare Tunnel (`/etc/cloudflared/config.yml`) at `api-gem.alenahan.net` / `api-gem-dev.alenahan.net`. `gem-web` / `gem-web-dev` (`vite preview`) are retired.
- Domain moved from `aidanlenahan.com` 2026-12-09; old hosts 301/308-redirect at Cloudflare.
- Deploy: `npm run deploy:prod` / `npm run deploy:dev` build both apps, run migrations, restart the API, then publish the web build with `wrangler pages deploy` (token in `/etc/gem/cloudflare-pages.token`). Prod keeps the last 5 API builds in `apps/api/releases/`.
- Rollback: `scripts/rollback-prod.sh web|api|both` — web rolls back to the previous Pages deployment, API restores the previous build and restarts.
- Database: one Postgres 16 container with `gem_prod` (role `gem_prod_app`) and `gem_staging` (role `gem_staging_app`). Both roles are non-superuser and can connect only to their own database; `gem` stays as the admin superuser. Set up by `scripts/setup/split-db-roles.sh`.
- Backups: nightly `pg_dump` to `backups/` (`scripts/nightly-db-backup.sh`, 14 kept; the script says how to switch from the user crontab to the systemd timer in `infra/systemd`). Off-site restic-to-R2 script (`scripts/offsite-backup.sh`) is ready but not active until R2 is enabled.
- Sentry environments come from `APP_ENV` (`production` / `staging`).
- CI (GitHub Actions): `Security` (typecheck, lint, tests, build, npm audit, TruffleHog, Semgrep; emails results through Cloudflare Email Sending), `CodeQL`, `Dependency Review` on PRs, and `Release` (creates the GitHub release when a `v*` tag is pushed)
- Redis and MinIO run in local Docker alongside Postgres (`infra/docker-compose.yml`)

## Observability
- Logging: Pino
- Error tracking: Sentry
- Metrics: OpenTelemetry + hosted dashboard (Grafana Cloud or equivalent)

## Testing
- Unit: Vitest
- Component: `@testing-library/react` + `@testing-library/user-event` (happy-dom / jsdom)
- API integration: Vitest against a running API with a throwaway Postgres + Redis (`scripts/test-integration-local.sh`)
- E2E: Playwright
- Contract validation: Zod schemas shared between client/server

## Security Baseline
- Input validation on all writes
- Rate limiting (auth, messaging, notification endpoints)
- Uploads checked by file signature and re-encoded, which drops metadata
- Encryption in transit + at rest via provider defaults
- Secrets in environment variables only (`.env` not committed)
- Vulnerable transitive deps pinned via root `package.json` `overrides` (`ws`, `effect`)

## Why This Stack
- TypeScript end-to-end lowers schema drift risk.
- Fastify + Postgres + Redis scales well for chat + event workloads.
- React/Vite + PWA support gives fast web and installable app from one codebase.
- Queue-backed notifications avoid blocking request paths.