import { randomUUID } from "crypto";
import { z } from "zod";
import { app } from "../app.js";
import { prisma, redis } from "../clients.js";
import {
  cleanupDemoSession,
  DEMO_ACTIVE_SET,
  DEMO_DEVICE_KEY,
  DEMO_DURATION_MS,
  DEMO_MAX_CONCURRENT,
  DEMO_QUEUE_ZSET,
  DEMO_SESSION_KEY,
  demoCleanupQueue,
} from "../jobs/demoCleanup.js";
import { seedDemoData } from "../jobs/demoSeed.js";
import { hashPassword } from "../lib/secrets.js";
import { clearAuthCookie } from "../lib/sessions.js";

// ============================================================================
// Demo Routes
// ============================================================================

// POST /demo/start — claim a demo slot or enter the queue
app.post("/demo/start", { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = z.object({ deviceId: z.string().min(8).max(64) }).safeParse(request.body);
  if (!body.success) return reply.status(400).send({ error: "deviceId required", code: "VALIDATION_ERROR" });
  const { deviceId } = body.data;

  // Reuse existing active session for this device
  const existingSessionId = await redis.get(DEMO_DEVICE_KEY(deviceId));
  if (existingSessionId) {
    const session = await redis.hgetall(DEMO_SESSION_KEY(existingSessionId));
    if (session?.userId && session?.expiresAt) {
      const expiresAt = parseInt(session.expiresAt, 10);
      if (expiresAt > Date.now()) {
        const remainingSeconds = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
        const token = await reply.jwtSign(
          { sub: session.userId, email: session.email, isDemo: true, demoSessionId: existingSessionId },
          { expiresIn: `${remainingSeconds}s` }
        );
        reply.setCookie("gem_token", token, {
          httpOnly: true, secure: process.env.NODE_ENV === "production",
          sameSite: "strict", path: "/", maxAge: remainingSeconds,
        });
        return reply.send({
          status: "active", sessionId: existingSessionId, expiresAt,
          user: { id: session.userId, name: "Demo User", username: "demo", email: "email@example.com", isDemo: true },
        });
      }
      // Expired — clean up stale keys without DB (user may already be deleted)
      await redis.del(DEMO_SESSION_KEY(existingSessionId));
      await redis.srem(DEMO_ACTIVE_SET, existingSessionId);
      await redis.del(DEMO_DEVICE_KEY(deviceId));
    }
  }

  // Check slot availability
  const activeCount = await redis.scard(DEMO_ACTIVE_SET);
  if (activeCount >= DEMO_MAX_CONCURRENT) {
    const score = await redis.zscore(DEMO_QUEUE_ZSET, deviceId);
    if (!score) await redis.zadd(DEMO_QUEUE_ZSET, Date.now(), deviceId);
    const rank = await redis.zrank(DEMO_QUEUE_ZSET, deviceId);
    return reply.send({ status: "queued", position: (rank ?? 0) + 1 });
  }

  // Remove from queue if waiting
  await redis.zrem(DEMO_QUEUE_ZSET, deviceId);

  // Create demo user in DB
  const sessionId = randomUUID();
  const sessionShort = sessionId.replace(/-/g, "").slice(0, 10);
  const demoEmail = `demo-${sessionShort}@gem-demo.internal`;
  const demoUsername = `demo_${sessionShort}`;
  const expiresAt = Date.now() + DEMO_DURATION_MS;

  const demoUser = await prisma.user.create({
    data: {
      email: demoEmail,
      name: "Demo User",
      username: demoUsername,
      emailVerified: true,
      onboardingDone: true,
      passwordHash: await hashPassword(randomUUID()),
    },
    select: { id: true },
  });

  // Seed three demo groups with dummy users and events
  const dummyUserIds = await seedDemoData(demoUser.id);

  // Track session in Redis (including dummy user IDs for cleanup)
  const sessionTtlSec = Math.ceil(DEMO_DURATION_MS / 1000) + 120;
  await redis.hset(DEMO_SESSION_KEY(sessionId), {
    userId: demoUser.id,
    deviceId,
    email: demoEmail,
    startedAt: String(Date.now()),
    expiresAt: String(expiresAt),
    dummyUserIds: JSON.stringify(dummyUserIds),
  });
  await redis.expire(DEMO_SESSION_KEY(sessionId), sessionTtlSec);
  await redis.sadd(DEMO_ACTIVE_SET, sessionId);
  await redis.set(DEMO_DEVICE_KEY(deviceId), sessionId, "EX", sessionTtlSec);

  // Schedule auto-cleanup after 5 min
  await demoCleanupQueue.add(
    "cleanup",
    { sessionId, userId: demoUser.id, deviceId },
    { delay: DEMO_DURATION_MS, jobId: `demo-cleanup-${sessionId}` }
  );

  // Issue short-lived JWT (5 min)
  const token = await reply.jwtSign(
    { sub: demoUser.id, email: demoEmail, isDemo: true, demoSessionId: sessionId },
    { expiresIn: "5m" }
  );
  reply.setCookie("gem_token", token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "strict", path: "/", maxAge: Math.ceil(DEMO_DURATION_MS / 1000),
  });

  return reply.send({
    status: "active", sessionId, expiresAt,
    user: { id: demoUser.id, name: "Demo User", username: "demo", email: "email@example.com", isDemo: true },
  });
});

// POST /demo/end — end demo session + cleanup all data
app.post("/demo/end", async (request, reply) => {
  try {
    await request.jwtVerify();
  } catch {
    clearAuthCookie(reply);
    return reply.send({ ok: true });
  }
  const payload = request.user as { sub?: string; isDemo?: boolean; demoSessionId?: string };
  if (payload.isDemo && payload.demoSessionId) {
    const sessionId = payload.demoSessionId;
    const session = await redis.hgetall(DEMO_SESSION_KEY(sessionId));
    if (session?.userId) {
      await cleanupDemoSession(sessionId, session.userId, session.deviceId ?? "");
    }
  }
  clearAuthCookie(reply);
  return reply.send({ ok: true });
});

// GET /demo/status/:deviceId — poll for queue position or slot readiness
app.get("/demo/status/:deviceId", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const { deviceId } = request.params as { deviceId: string };

  // Check for active session
  const sessionId = await redis.get(DEMO_DEVICE_KEY(deviceId));
  if (sessionId) {
    const session = await redis.hgetall(DEMO_SESSION_KEY(sessionId));
    if (session?.expiresAt) {
      const expiresAt = parseInt(session.expiresAt, 10);
      if (expiresAt > Date.now()) {
        return reply.send({ status: "active", sessionId, expiresAt });
      }
    }
    await redis.del(DEMO_DEVICE_KEY(deviceId));
  }

  // Check queue position
  const rank = await redis.zrank(DEMO_QUEUE_ZSET, deviceId);
  if (rank !== null) {
    const activeCount = await redis.scard(DEMO_ACTIVE_SET);
    if (activeCount < DEMO_MAX_CONCURRENT) {
      return reply.send({ status: "slot_ready" });
    }
    return reply.send({ status: "queued", position: rank + 1 });
  }

  return reply.send({ status: "none" });
});
