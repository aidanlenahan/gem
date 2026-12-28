import "dotenv/config";
import * as Sentry from "@sentry/node";
import ms from "ms";
import { configureWebPushFromEnv } from "./lib/notifications.js";

// Everything read from the environment at startup. A bad value stops the process here.

// P3: Enforce TLS for Redis in production (skip for loopback — no TLS needed on localhost).
export const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
const redisIsLoopback = /^rediss?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(redisUrl);
if (process.env.NODE_ENV === "production" && !redisIsLoopback && !redisUrl.startsWith("rediss://")) {
  throw new Error("Production Redis must use TLS — set REDIS_URL to a rediss:// connection string");
}

// P3: Enforce SSL for Postgres in production (skip for loopback — no TLS needed on localhost).
export const connectionString = process.env.DATABASE_URL || "postgresql://gem:gem@localhost:5432/gem_dev";
export const dbIsLoopback = /[@/](127\.0\.0\.1|localhost)(:\d+)?\//.test(connectionString);
if (process.env.NODE_ENV === "production" && !dbIsLoopback && !connectionString.includes("sslmode=")) {
  throw new Error("Production DATABASE_URL must include sslmode=require");
}

export const s3Bucket = process.env.S3_BUCKET || "gem-media";

export const pushConfigured = configureWebPushFromEnv();

// Admin emails — read from env var only (no hardcoded fallback)
export const ADMIN_EMAILS = (process.env.ADMIN_EMAILS ?? "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export const authSecret = process.env.AUTH_SECRET ?? "";
if (authSecret.length < 32) {
  throw new Error("AUTH_SECRET must be set and at least 32 characters");
}

export const calendarWebhookSecret = process.env.CALENDAR_WEBHOOK_SECRET ?? "";
if (!calendarWebhookSecret) {
  throw new Error("CALENDAR_WEBHOOK_SECRET must be set");
}

export const configuredWebOrigins = (process.env.WEB_ALLOWED_ORIGINS ?? process.env.WEB_BASE_URL ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (configuredWebOrigins.length === 0) {
  throw new Error("Set WEB_BASE_URL or WEB_ALLOWED_ORIGINS to allowed web origins");
}

// P1 security: JWT expiry must not exceed 30 days. Default: 7 days.
// Validates expiry on startup to prevent token hijacking.
export const jwtExpiresIn = process.env.JWT_EXPIRES_IN || "7d";
const validateJwtExpiry = () => {
  const expiryMs = ms(jwtExpiresIn as ms.StringValue);
  if (!expiryMs || expiryMs > ms("30d")) {
    throw new Error(
      `JWT_EXPIRES_IN must be a valid duration ≤ 30 days; got "${jwtExpiresIn}"`
    );
  }
  console.info(`[startup] JWT expiry configured: ${jwtExpiresIn} (${expiryMs / 1000}s)`);
};
validateJwtExpiry();

export const configuredWebSocketOrigins = configuredWebOrigins.map((origin) => {
  if (origin.startsWith("https://")) return origin.replace("https://", "wss://");
  if (origin.startsWith("http://")) return origin.replace("http://", "ws://");
  return origin;
});

const sentryDsn = process.env.SENTRY_DSN_API || process.env.SENTRY_DSN;
export const sentryEnabled = Boolean(sentryDsn);

if (sentryEnabled) {
  Sentry.init({
    dsn: sentryDsn,
    // APP_ENV separates prod from dev (both run with NODE_ENV=production).
    environment: process.env.APP_ENV || process.env.NODE_ENV || "development",
    release: process.env.SENTRY_RELEASE,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0),
    beforeSend(event) {
      if (event.request?.data) {
        delete event.request.data;
      }
      if (event.request?.cookies) {
        delete event.request.cookies;
      }
      if (event.request?.headers?.authorization) {
        event.request.headers.authorization = "[REDACTED]";
      }
      return event;
    },
  });
}


export const port = Number(process.env.PORT || 4000);
export const host = process.env.API_HOST || (process.env.NODE_ENV === "production" ? "127.0.0.1" : "0.0.0.0");
