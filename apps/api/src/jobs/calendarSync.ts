import * as Sentry from "@sentry/node";
import { Queue, Worker } from "bullmq";
import { app } from "../app.js";
import { QUEUE_PREFIX, queueConnection, redis, workerConnection } from "../clients.js";
import { sentryEnabled } from "../config.js";
import { reportError } from "../lib/errorReporter.js";

export const calendarSyncQueue = new Queue<CalendarSyncJobData>("calendar-sync", {
  connection: queueConnection,
  prefix: QUEUE_PREFIX,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 1000,
    },
    removeOnComplete: 100,
    removeOnFail: 200,
  },
});

export const calendarSyncWorker = new Worker<CalendarSyncJobData>(
  "calendar-sync",
  async (job) => {
    const now = new Date();
    const revision = String(now.getTime());
    const key = `calendar:group:${job.data.groupId}:sync`;

    await workerConnection.hset(key, {
      revision,
      lastSyncedAt: now.toISOString(),
      reason: job.data.reason,
      eventId: job.data.eventId ?? "",
    });
  },
  { connection: workerConnection, prefix: QUEUE_PREFIX, concurrency: 5 }
);

calendarSyncWorker.on("failed", (job, error) => {
  if (sentryEnabled) {
    Sentry.captureException(error, {
      tags: { worker: "calendar-sync" },
      extra: { jobId: job?.id },
    });
  }
  void reportError(error, { source: "worker", jobId: job?.id, url: "calendar-sync" });
  app.log.error({ jobId: job?.id, err: error.message }, "Calendar sync job failed");
});

type CalendarSyncJobData = {
  groupId: string;
  reason: "manual" | "event_created" | "event_updated" | "event_deleted" | "event_invite_changed";
  eventId?: string;
};

export async function queueCalendarSync(
  groupId: string,
  reason: CalendarSyncJobData["reason"],
  eventId?: string
) {
  await calendarSyncQueue.add("sync", {
    groupId,
    reason,
    eventId,
  });
}

export async function getCalendarSyncMeta(groupId: string) {
  const key = `calendar:group:${groupId}:sync`;
  const meta = await redis.hgetall(key);

  return {
    revision: meta.revision || null,
    lastSyncedAt: meta.lastSyncedAt || null,
    reason: meta.reason || null,
  };
}
