import { randomBytes } from "crypto";
import { z } from "zod";
import { app } from "../app.js";
import { cache, prisma, redis } from "../clients.js";
import { cancelEventStartNotification } from "../jobs/eventReminders.js";
import { chatIo } from "../lib/live.js";
import { groupIdParamsSchema } from "../lib/params.js";
import { deleteEventFiles } from "../lib/upload.js";
import { validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { requireGroupMembership, requireRole } from "../middleware/authorization.js";

const createGroupBodySchema = z.object({
  name: z.string().min(1).max(60),
  description: z.string().max(500).optional(),
  avatarUrl: z.string().url().optional(),
  betaCode: z.string().optional(),
}).strict();

const updateGroupBodySchema = z.object({
  name: z.string().min(1).max(60).optional(),
  description: z.string().max(500).optional(),
  avatarUrl: z.string().url().nullable().optional(),
  statsEnabled: z.boolean().optional(),
}).strict();

// ============================================================================
// Groups CRUD Routes
// ============================================================================

app.get("/groups", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);

  const cacheKey = `cache:groups:${currentUser.id}`;
  const cached = await cache.get<{ groups: unknown[] }>(cacheKey);
  if (cached) {
    reply.header("Cache-Control", "private, no-cache");
    return reply.send(cached);
  }

  const memberships = await prisma.membership.findMany({
    where: { userId: currentUser.id },
    include: {
      group: {
        include: {
          _count: { select: { memberships: { where: { status: "active" } } } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const groups = memberships.map((m) => ({
    id: m.group.id,
    name: m.group.name,
    description: m.group.description,
    avatarUrl: m.group.avatarUrl,
    ownerId: m.group.ownerId,
    _count: { memberships: m.group._count.memberships },
    role: m.role,
    status: m.status,
    joinedAt: m.createdAt,
  }));

  const result = { groups };
  reply.header("Cache-Control", "private, no-cache");
  await cache.set(cacheKey, result, 30);
  return reply.send(result);
});

app.post("/groups", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(createGroupBodySchema, request.body);

  // Beta gate: if GROUP_CREATION_BETA_REQUIRED is set, validate code (skipped for demo users)
  if (process.env.GROUP_CREATION_BETA_REQUIRED === "true" && !currentUser.isDemo) {
    if (!body.betaCode) {
      return reply.status(403).send({ error: "An invite code is required to create a group.", code: "BETA_CODE_REQUIRED" });
    }
    // Check persistent code first (Redis override ?? env var)
    const redisGroupOverride = await redis.get("admin:group_creation_invite_code");
    const persistentGroupCode = redisGroupOverride ?? process.env.GROUP_CREATION_INVITE_CODE;
    const normalizedGroupCode = body.betaCode.trim().toUpperCase();
    const matchesGroupPersistent = persistentGroupCode && normalizedGroupCode === persistentGroupCode.trim().toUpperCase();

    if (!matchesGroupPersistent) {
      // Fall back to one-time DB code
      const betaCode = await prisma.betaCode.findUnique({ where: { code: normalizedGroupCode } });
      if (!betaCode || betaCode.type !== "group_creation" || betaCode.usedAt !== null) {
        return reply.status(403).send({ error: "Invalid or already used invite code.", code: "INVALID_BETA_CODE" });
      }
      // consume the one-time code
      await prisma.betaCode.update({
        where: { id: betaCode.id },
        data: { usedById: currentUser.id, usedAt: new Date() },
      });
    }
    // Persistent code: no DB update needed
  }

  const group = await prisma.group.create({
    data: {
      name: body.name,
      description: body.description,
      avatarUrl: body.avatarUrl,
      ownerId: currentUser.id,
      inviteCode: randomBytes(6).toString("hex"), // 12 hex chars
      memberships: {
        create: {
          userId: currentUser.id,
          role: "owner",
          status: "active",
        },
      },
      channels: {
        create: {
          name: "general",
          isInviteOnly: false,
        },
      },
    },
    include: {
      _count: { select: { memberships: true } },
    },
  });

  await cache.del(`cache:groups:${currentUser.id}`);
  return reply.status(201).send({ group });
});

app.get("/groups/:groupId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  await requireGroupMembership(prisma, currentUser.id, params.groupId);

  const groupCacheKey = `cache:group:${params.groupId}`;
  const cachedGroup = await cache.get<unknown>(groupCacheKey);
  if (cachedGroup) {
    reply.header("Cache-Control", "private, no-cache");
    return reply.send(cachedGroup); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
  }

  const group = await prisma.group.findUnique({
    where: { id: params.groupId },
    include: {
      _count: { select: { memberships: { where: { status: "active" } }, events: true, channels: true } },
    },
  });

  if (!group) {
    return reply.status(404).send({ error: "Group not found", code: "NOT_FOUND" });
  }

  const groupResult = { group };
  reply.header("Cache-Control", "private, no-cache");
  await cache.set(groupCacheKey, groupResult, 30);
  return reply.send(groupResult); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
});

app.patch("/groups/:groupId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);
  const body = await validateRequest(updateGroupBodySchema, request.body);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const group = await prisma.group.update({
    where: { id: params.groupId },
    data: {
      name: body.name,
      description: body.description,
      avatarUrl: body.avatarUrl,
      ...(body.statsEnabled !== undefined ? { statsEnabled: body.statsEnabled } : {}),
    },
  });

  await prisma.auditLog.create({
    data: {
      groupId: params.groupId,
      actorId: currentUser.id,
      action: "group_updated",
    },
  });

  await cache.del(`cache:group:${params.groupId}`, `cache:groups:${currentUser.id}`);
  return reply.send({ group });
});

app.delete("/groups/:groupId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner"]);

  const events = await prisma.event.findMany({ where: { groupId: params.groupId }, select: { id: true } });
  const channels = await prisma.channel.findMany({ where: { groupId: params.groupId }, select: { id: true } });
  await prisma.group.delete({ where: { id: params.groupId } });
  for (const event of events) {
    deleteEventFiles(event.id);
    await cancelEventStartNotification(event.id);
  }
  for (const channel of channels) chatIo?.in(`channel:${channel.id}`).socketsLeave(`channel:${channel.id}`);
  await cache.del(`cache:group:${params.groupId}`, `cache:groups:${currentUser.id}`);
  return reply.status(204).send();
});

// GET /groups/:groupId/audit-log — owner/admin views the group's audit log
app.get("/groups/:groupId/audit-log", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };
  const query = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(request.query);

  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const logs = await prisma.auditLog.findMany({
    where: { groupId },
    orderBy: { createdAt: "desc" },
    take: query.limit,
    include: {
      actor: { select: { id: true, name: true, avatarUrl: true } },
      targetUser: { select: { id: true, name: true } },
    },
  });

  return reply.send({ logs });
});

// GET /groups/:groupId/stats — admins always; members when statsEnabled
app.get("/groups/:groupId/stats", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };

  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  const isAdmin = membership.role === "owner" || membership.role === "admin";

  if (!isAdmin) {
    const group = await prisma.group.findUnique({ where: { id: groupId }, select: { statsEnabled: true } });
    if (!group?.statsEnabled) {
      return reply.status(403).send({ error: "Stats are not enabled for this group", code: "FORBIDDEN" });
    }
  }

  const [
    totalEvents,
    rsvpCounts,
    memberRsvpCounts,
    eventsWithTags,
    storageResult,
    totalMembers,
    totalMessages,
  ] = await Promise.all([
    prisma.event.count({ where: { groupId } }),
    prisma.rSVP.groupBy({
      by: ["status"],
      where: { event: { groupId } },
      _count: { _all: true },
    }),
    prisma.rSVP.groupBy({
      by: ["userId"],
      where: { event: { groupId }, status: "yes" },
      _count: { _all: true },
      orderBy: { _count: { userId: "desc" } },
      take: 5,
    }),
    prisma.event.findMany({
      where: { groupId },
      select: { tags: { select: { id: true, name: true, color: true } } },
    }),
    prisma.mediaAsset.aggregate({
      where: { event: { groupId } },
      _sum: { sizeBytes: true },
    }),
    prisma.membership.count({ where: { groupId, status: "active" } }),
    prisma.message.count({ where: { channel: { groupId } } }),
  ]);

  const totalMedia = await prisma.mediaAsset.count({ where: { event: { groupId } } });

  // Resolve top member names
  const topMemberIds = memberRsvpCounts.map((r) => r.userId);
  const topMemberUsers = await prisma.user.findMany({
    where: { id: { in: topMemberIds } },
    select: { id: true, name: true, username: true, avatarUrl: true },
  });
  const topMembers = memberRsvpCounts.map((r) => {
    const user = topMemberUsers.find((u) => u.id === r.userId);
    return { userId: r.userId, name: user?.name ?? "Unknown", username: user?.username ?? null, avatarUrl: user?.avatarUrl ?? null, rsvpYesCount: r._count._all };
  });

  // Count tags from implicit m2m relation
  const tagCountMap = new Map<string, { name: string; color: string | null; count: number }>();
  for (const event of eventsWithTags) {
    for (const tag of event.tags) {
      const existing = tagCountMap.get(tag.id);
      if (existing) existing.count++;
      else tagCountMap.set(tag.id, { name: tag.name, color: tag.color, count: 1 });
    }
  }
  const topTagsResolved = Array.from(tagCountMap.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 5)
    .map(([tagId, t]) => ({ tagId, name: t.name, color: t.color, eventCount: t.count }));

  const rsvpByStatus: Record<string, number> = {};
  for (const r of rsvpCounts) {
    rsvpByStatus[r.status] = r._count._all;
  }

  return reply.send({
    totalEvents,
    totalMembers,
    totalMessages,
    totalMedia,
    storageBytes: storageResult._sum.sizeBytes ?? 0,
    rsvpByStatus,
    topMembers,
    topTags: topTagsResolved,
  });
});
