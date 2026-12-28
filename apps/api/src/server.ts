// Starts the API: config.ts reads the environment, app.ts sets up Fastify, routes/ and jobs/ do the work.
import * as Sentry from "@sentry/node";
import { app } from "./app.js";
import { prisma, queueConnection, redis, workerConnection } from "./clients.js";
import { host, port, sentryEnabled } from "./config.js";
import { calendarSyncQueue, calendarSyncWorker } from "./jobs/calendarSync.js";
import { demoCleanupQueue, demoCleanupWorker } from "./jobs/demoCleanup.js";
import { notificationQueue, notificationWorker } from "./jobs/notificationQueue.js";
import { reportError } from "./lib/errorReporter.js";
import { chatIo } from "./lib/live.js";
import { verifyMailTransporter } from "./lib/mailer.js";
import { NOTIFICATION_INBOX_TTL_DAYS } from "./routes/notifications.js";
import { registerPollRoutes } from "./routes/polls.js";

// Loading these adds their routes to the app
import "./routes/account.js";
import "./routes/admin.js";
import "./routes/albums.js";
import "./routes/auth.js";
import "./routes/calendar.js";
import "./routes/channels.js";
import "./routes/demo.js";
import "./routes/eventTemplates.js";
import "./routes/events.js";
import "./routes/groups.js";
import "./routes/media.js";
import "./routes/members.js";
import "./routes/rsvps.js";
import "./routes/system.js";
import "./routes/tags.js";
import "./routes/users.js";
import "./chat.js";

registerPollRoutes(app, prisma);

await app.listen({ port, host });

// Verify SMTP connectivity once at startup (non-blocking)
void verifyMailTransporter();

// Purge NotificationEvent records older than the inbox TTL.
// Runs once immediately on startup, then every 24 h.
const purgeExpiredNotifications = async () => {
  const cutoff = new Date(Date.now() - NOTIFICATION_INBOX_TTL_DAYS * 24 * 60 * 60 * 1000);
  const { count } = await prisma.notificationEvent.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  if (count > 0) {
    app.log.info({ deleted: count }, "Purged expired notification events");
  }
};
void purgeExpiredNotifications();
const _notificationPurgeInterval = setInterval(
  () => void purgeExpiredNotifications(),
  24 * 60 * 60 * 1000
).unref();

// Graceful shutdown
const gracefulShutdown = async () => {
  await demoCleanupWorker.close();
  await demoCleanupQueue.close();
  await calendarSyncWorker.close();
  await calendarSyncQueue.close();
  await notificationWorker.close();
  await notificationQueue.close();
  workerConnection.disconnect();
  queueConnection.disconnect();
  await chatIo?.close();
  await app.close();
  await prisma.$disconnect();
  redis.disconnect();
  process.exit(0);
};

process.on("SIGTERM", gracefulShutdown);
process.on("SIGINT", gracefulShutdown);

process.on("uncaughtException", (error) => {
  app.log.fatal({ err: error }, "Uncaught exception");
  // Flush Sentry before exiting, otherwise the crash event is usually lost.
  void Promise.allSettled([
    reportError(error, { source: "process", url: "uncaughtException" }),
    sentryEnabled ? Sentry.flush(2000) : Promise.resolve(true),
  ]).finally(() => process.exit(1));
});

process.on("unhandledRejection", (reason) => {
  const error = reason instanceof Error ? reason : new Error(String(reason));
  app.log.error({ err: error }, "Unhandled promise rejection");
  void reportError(error, { source: "process", url: "unhandledRejection" });
});
