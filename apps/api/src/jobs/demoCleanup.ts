import { Queue, Worker } from "bullmq";
import { app } from "../app.js";
import { prisma, QUEUE_PREFIX, queueConnection, redis, workerConnection } from "../clients.js";

// ============================================================================
// Demo Cleanup Queue — auto-deletes demo user data after 5 minutes
// ============================================================================

interface DemoCleanupJobData {
  sessionId: string;
  userId: string;
  deviceId: string;
}

export const DEMO_DURATION_MS = 5 * 60 * 1000; // 5 minutes
export const DEMO_MAX_CONCURRENT = 5;
export const DEMO_SESSION_KEY = (id: string) => `demo:session:${id}`;
export const DEMO_DEVICE_KEY = (deviceId: string) => `demo:device:${deviceId}`;
export const DEMO_ACTIVE_SET = "demo:active_ids";
export const DEMO_QUEUE_ZSET = "demo:queue";

export async function cleanupDemoSession(sessionId: string, userId: string, deviceId: string) {
  // Retrieve dummy user IDs stored at session creation
  const dummyIdsRaw = await redis.hget(DEMO_SESSION_KEY(sessionId), "dummyUserIds");
  const dummyUserIds: string[] = dummyIdsRaw ? JSON.parse(dummyIdsRaw) : [];

  try {
    await prisma.group.deleteMany({ where: { ownerId: userId } });
  } catch {
    // already gone
  }
  try {
    await prisma.user.delete({ where: { id: userId } });
  } catch {
    // already gone
  }
  // Delete dummy (non-real) users created for this session
  if (dummyUserIds.length > 0) {
    try {
      await prisma.user.deleteMany({ where: { id: { in: dummyUserIds } } });
    } catch {
      // already gone
    }
  }
  await redis.del(DEMO_SESSION_KEY(sessionId));
  await redis.srem(DEMO_ACTIVE_SET, sessionId);
  if (deviceId) await redis.del(DEMO_DEVICE_KEY(deviceId));
}

export const demoCleanupQueue = new Queue<DemoCleanupJobData>("demo-cleanup", {
  connection: queueConnection,
  prefix: QUEUE_PREFIX,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 100,
    removeOnFail: 100,
  },
});

export const demoCleanupWorker = new Worker<DemoCleanupJobData>(
  "demo-cleanup",
  async (job) => {
    const { sessionId, userId, deviceId } = job.data;
    await cleanupDemoSession(sessionId, userId, deviceId);
  },
  { connection: workerConnection, prefix: QUEUE_PREFIX, concurrency: 5 }
);

demoCleanupWorker.on("failed", (job, error) => {
  app.log.error({ jobId: job?.id, err: error.message }, "Demo cleanup job failed");
});
