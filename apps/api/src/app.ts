import compress from "@fastify/compress";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import * as Sentry from "@sentry/node";
import Fastify from "fastify";
import { prisma, redis, s3 } from "./clients.js";
import { authSecret, configuredWebOrigins, configuredWebSocketOrigins, sentryEnabled } from "./config.js";
import { reportError } from "./lib/errorReporter.js";
import { errorHandler } from "./lib/errors.js";
import { rateLimitKey, rateLimitMax } from "./lib/rateLimit.js";
import { UPLOAD_MAX_BYTES } from "./lib/upload.js";

// Create Fastify app.
// trustProxy: "loopback" = trust X-Forwarded-For only from local proxies (cloudflared
// connects via 127.0.0.1), so request.ip resolves to the real client IP rather than
// the tunnel's loopback address. Fastify >=5.12 ignores numeric hop counts (fails
// closed), so an address-based value is required.
export const app = Fastify({
  logger: {
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "body.password",
        "body.newPassword",
        "body.currentPassword",
        "body.token",
        "body.code",
        "body.otp",
        "body.resetCode",
        "body.verificationCode",
        "body.betaCode",
        "body.calendarToken",
        "body.p256dh",
        "body.auth",
      ],
      censor: "[REDACTED]",
    },
  },
  trustProxy: "loopback",
});

export const processStartedAtMs = Date.now();
export let requestCount = 0;
export const responseStatusBuckets: Record<string, number> = {
  "2xx": 0,
  "3xx": 0,
  "4xx": 0,
  "5xx": 0,
};
export const responseLatencyMsWindow: number[] = [];

function getStatusBucket(statusCode: number) {
  if (statusCode >= 500) return "5xx";
  if (statusCode >= 400) return "4xx";
  if (statusCode >= 300) return "3xx";
  return "2xx";
}

function pushLatencySample(latencyMs: number) {
  responseLatencyMsWindow.push(latencyMs);
  if (responseLatencyMsWindow.length > 500) {
    responseLatencyMsWindow.shift();
  }
}

// Register plugins
await app.register(compress, { global: true, threshold: 1024 });

await app.register(helmet, {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'", ...configuredWebOrigins, ...configuredWebSocketOrigins],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
    },
  },
  // Explicit HSTS: 1-year max-age, not relying on helmet version defaults.
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
});

// P3: Permissions-Policy — helmet 8.x doesn't expose this header, so set it directly.
// Locks down APIs the app never uses to reduce browser-side attack surface.
app.addHook("onSend", async (_request, reply) => {
  reply.header(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
  );
});

await app.register(cors, {
  origin: configuredWebOrigins,
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
});

await app.register(cookie);

await app.register(jwt, {
  secret: authSecret,
  cookie: {
    cookieName: "gem_token",
    signed: false,
  },
});

await app.register(rateLimit, {
  global: true,
  max: rateLimitMax,
  timeWindow: "1 minute",
  redis,
  keyGenerator: rateLimitKey,
});

await app.register(multipart, {
  limits: {
    fileSize: UPLOAD_MAX_BYTES,
    files: 1,
    fields: 5,  // allow caption and other small text fields alongside file uploads
  },
});

// Attach clients to app context for route handlers
app.decorate("prisma", prisma);
app.decorate("redis", redis);
app.decorate("s3", s3);

// Register error handler
app.setErrorHandler((error, request, reply) => {
  const normalizedError = error instanceof Error ? error : new Error(String(error));
  const statusCode = (error as { statusCode?: number }).statusCode;

  if (sentryEnabled && (!statusCode || statusCode >= 500)) {
    Sentry.captureException(normalizedError, {
      tags: {
        method: request.method,
        route: request.routeOptions.url,
      },
      extra: {
        path: request.url,
        userId: (request as { user?: { id?: string } }).user?.id,
      },
    });
  }

  // Email alert for genuine server errors (not 4xx client errors)
  if (!statusCode || statusCode >= 500) {
    void reportError(normalizedError, {
      source: "api",
      method: request.method,
      url: request.url,
      userId: (request as { user?: { id?: string } }).user?.id,
    });
  }

  return errorHandler(normalizedError, request, reply);
});

app.addHook("onResponse", async (request, reply) => {
  requestCount += 1;
  responseStatusBuckets[getStatusBucket(reply.statusCode)] += 1;
  pushLatencySample(reply.elapsedTime);
});
