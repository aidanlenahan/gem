import { app, processStartedAtMs, requestCount, responseLatencyMsWindow, responseStatusBuckets } from "../app.js";
import { prisma, redis, s3 } from "../clients.js";
import { sentryEnabled } from "../config.js";
import { calendarSyncQueue } from "../jobs/calendarSync.js";
import { notificationQueue } from "../jobs/notificationQueue.js";
import { reportError } from "../lib/errorReporter.js";
import { checkDatabase, checkRedis, checkStorage, HealthStatus } from "../lib/health.js";
import { requireAdminEmail } from "../middleware/admin.js";

function percentile(sortedValues: number[], p: number) {
  if (sortedValues.length === 0) return 0;
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1)
  );
  return sortedValues[index];
}

// ============================================================================
// Client Error Reporting
// ============================================================================

// Receives unhandled errors from the React frontend (ErrorBoundary + window.onerror).
// Rate-limited aggressively; always returns 204 so the client learns nothing.
app.post(
  "/internal/client-error",
  { config: { rateLimit: { max: 10, timeWindow: "5 minutes" } } },
  async (request, reply) => {
    // Deliberately tolerant (no schema): a crashing client should never get its
    // report rejected. Every field is type-checked and length-capped below.
    const body = (request.body ?? {}) as Record<string, unknown>;

    const message =
      typeof body.message === "string" && body.message
        ? body.message.slice(0, 500)
        : "Client error";
    const stack =
      typeof body.stack === "string" ? body.stack.slice(0, 4000) : message;
    const url =
      typeof body.url === "string" ? body.url.slice(0, 500) : undefined;
    const userAgent =
      typeof body.userAgent === "string"
        ? body.userAgent.slice(0, 300)
        : request.headers["user-agent"]?.slice(0, 300);

    const error = new Error(message);
    error.stack = stack;

    void reportError(error, { source: "client", url, userAgent });

    return reply.status(204).send();
  }
);

// ============================================================================
// Health Check Routes
// ============================================================================

app.get("/health", async (request, reply) => {
  if (process.env.NODE_ENV === "production" && request.ip === "127.0.0.1") {
    app.log.warn("trustProxy misconfiguration: request.ip is 127.0.0.1 — check proxy hop count");
  }
  return reply.send({ status: "ok", timestamp: new Date().toISOString() });
});

app.get<{ Reply: HealthStatus }>("/health/db", async (request, reply) => {
  const status = await checkDatabase(prisma);
  const code = status.status === "ok" ? 200 : 503;
  return reply.status(code).send(status);
});

app.get<{ Reply: HealthStatus }>("/health/redis", async (request, reply) => {
  const status = await checkRedis(redis);
  const code = status.status === "ok" ? 200 : 503;
  return reply.status(code).send(status);
});

app.get<{ Reply: HealthStatus }>("/health/storage", async (request, reply) => {
  const status = await checkStorage(s3);
  const code = status.status === "ok" ? 200 : 503;
  return reply.status(code).send(status);
});

app.get("/metrics", {
  preHandler: async (request, reply) => {
    await requireAdminEmail(request, reply, prisma);
  },
}, async (request, reply) => {
  const sortedLatencies = [...responseLatencyMsWindow].sort((a, b) => a - b);
  const [notificationQueueCounts, calendarQueueCounts] = await Promise.all([
    notificationQueue.getJobCounts("waiting", "active", "completed", "failed", "delayed"),
    calendarSyncQueue.getJobCounts("waiting", "active", "completed", "failed", "delayed"),
  ]);

  return reply.send({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - processStartedAtMs) / 1000),
    requests: {
      total: requestCount,
      byStatusBucket: responseStatusBuckets,
      latencyMs: {
        samples: sortedLatencies.length,
        p50: percentile(sortedLatencies, 50),
        p95: percentile(sortedLatencies, 95),
        p99: percentile(sortedLatencies, 99),
      },
    },
    queues: {
      notificationFanout: notificationQueueCounts,
      calendarSync: calendarQueueCounts,
    },
    sentry: {
      enabled: sentryEnabled,
      environment: process.env.NODE_ENV || "development",
    },
  });
});

app.get("/health/all", async (request, reply) => {
  const [db, redisStatus, storage] = await Promise.all([
    checkDatabase(prisma),
    checkRedis(redis),
    checkStorage(s3),
  ]);

  const statuses = [db, redisStatus, storage];
  const overallStatus = statuses.every((s) => s.status === "ok")
    ? "ok"
    : statuses.some((s) => s.status === "unhealthy")
      ? "unhealthy"
      : "degraded";

  return reply.status(overallStatus === "ok" ? 200 : 503).send({
    status: overallStatus,
    checks: { db, redis: redisStatus, storage },
    timestamp: new Date().toISOString(),
  });
});

// ============================================================================
// Event and RSVP Routes (Phase 2)
// ============================================================================

app.get("/", async (request, reply) => {
  return reply.send({
    name: "GEM API",
    status: "running",
    endpoints: [
      "/auth/dev-token",
      "/auth/register",
      "/auth/verify-email",
      "/auth/resend-verification",
      "/auth/login",
      "/auth/request-login-code",
      "/auth/verify-login-code",
      "/auth/forgot-password",
      "/auth/reset-password",
      "/health",
      "/health/db",
      "/health/redis",
      "/health/storage",
      "/notifications/config",
      "/notifications/subscribe",
      "/notifications/test/push",
      "/notifications/test/email",
      "/notifications/preferences/tags",
      "/media/upload-url",
      "/media/complete",
      "/events/:id/media",
      "/events",
      "/events/:id/messages",
      "/events/:id/messages/:messageId/pin",
      "/events/:id/calendar.ics",
      "/events/:id/calendar/google-link",
      "/groups/:groupId/calendar.ics",
      "/calendar/group-feed/:token.ics",
      "/calendar/user-feed/:token.ics",
      "/calendar/sync/webhook",
    ],
  });
});
