import * as Sentry from "@sentry/node";
import { Queue, Worker } from "bullmq";
import { app } from "../app.js";
import { prisma, QUEUE_PREFIX, queueConnection, workerConnection } from "../clients.js";
import { sentryEnabled } from "../config.js";
import { reportError } from "../lib/errorReporter.js";
import { chatIo } from "../lib/live.js";
import { createNotificationFanout, type NotificationFanoutJobData } from "./notifications.js";

export const notificationQueue = new Queue<NotificationFanoutJobData>(
  "notification-fanout",
  {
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
  }
);

const fanOutNotification = createNotificationFanout({ prisma, log: () => app.log, io: () => chatIo });
export const notificationWorker = new Worker<NotificationFanoutJobData>(
  "notification-fanout",
  (job) => fanOutNotification(job.data),
  { connection: workerConnection, prefix: QUEUE_PREFIX, concurrency: 5 }
);

notificationWorker.on("failed", (job, error) => {
  if (sentryEnabled) {
    Sentry.captureException(error, {
      tags: { worker: "notification-fanout" },
      extra: { jobId: job?.id },
    });
  }
  void reportError(error, { source: "worker", jobId: job?.id, url: "notification-fanout" });
  app.log.error({ jobId: job?.id, err: error.message }, "Notification fanout job failed");
});
