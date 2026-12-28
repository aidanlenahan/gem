import { z } from "zod";
import { app } from "../app.js";
import { prisma } from "../clients.js";
import { chatIo } from "../lib/live.js";
import { dropLostChannelAccess } from "../lib/membership.js";
import { groupIdParamsSchema } from "../lib/params.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { isAdminRole, requireChannelAccess, requireGroupMembership, requireRole } from "../middleware/authorization.js";

const createChannelBodySchema = z.object({
  name: z.string().min(1).max(100),
  isInviteOnly: z.boolean().optional(),
}).strict();

const channelParamsSchema = z.object({
  groupId: schemas.id,
  channelId: schemas.id,
});

const channelMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: schemas.id.optional(),
});

// ============================================================================
// Channel CRUD Routes
// ============================================================================

app.get("/groups/:groupId/channels", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  const callerMembership = await requireGroupMembership(prisma, currentUser.id, params.groupId);

  const channels = await prisma.channel.findMany({
    where: {
      groupId: params.groupId,
      ...(isAdminRole(callerMembership.role)
        ? {}
        : { OR: [{ isInviteOnly: false }, { subscriptions: { some: { userId: currentUser.id } } }] }),
    },
    include: {
      _count: { select: { subscriptions: true, messages: true } },
      subscriptions: {
        where: { userId: currentUser.id },
        select: { id: true },
      },
      tags: { select: { id: true, name: true, color: true } },
    },
    orderBy: { name: "asc" },
  });

  // Fetch read states and compute unread counts in parallel
  const readStates = await prisma.channelReadState.findMany({
    where: { userId: currentUser.id, channelId: { in: channels.map((c) => c.id) } },
    select: { channelId: true, lastReadAt: true },
  });
  const readMap = new Map(readStates.map((r) => [r.channelId, r.lastReadAt]));

  const unreadCounts = await Promise.all(
    channels.map((ch) =>
      prisma.message.count({
        where: {
          channelId: ch.id,
          createdAt: { gt: readMap.get(ch.id) ?? new Date(0) },
        },
      })
    )
  );

  // general channel always first, rest alphabetical
  const sorted = [
    ...channels.map((ch, i) => ({ ch, unread: unreadCounts[i] })).filter(({ ch }) => ch.isGeneral),
    ...channels.map((ch, i) => ({ ch, unread: unreadCounts[i] })).filter(({ ch }) => !ch.isGeneral),
  ];

  reply.header("Cache-Control", "private, no-cache");
  return reply.send({
    myRole: callerMembership.role,
    channels: sorted.map(({ ch, unread }) => ({
      id: ch.id,
      name: ch.name,
      isGeneral: ch.isGeneral,
      isInviteOnly: ch.isInviteOnly,
      subscriberCount: ch._count.subscriptions,
      messageCount: ch._count.messages,
      isSubscribed: ch.subscriptions.length > 0,
      tags: ch.tags,
      unreadCount: unread,
    })),
  });
});

app.post("/groups/:groupId/channels", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);
  const body = await validateRequest(createChannelBodySchema, request.body);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const channel = await prisma.channel.create({
    data: {
      groupId: params.groupId,
      name: body.name,
      isInviteOnly: body.isInviteOnly ?? false,
    },
  });

  // Auto-subscribe the creator so they can immediately use the channel they just made
  await prisma.channelSubscription.create({
    data: { userId: currentUser.id, channelId: channel.id },
  });

  return reply.status(201).send({ channel });
});

app.post("/groups/:groupId/channels/:channelId/subscribe", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(channelParamsSchema, request.params);

  await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);

  const subscription = await prisma.channelSubscription.upsert({
    where: { userId_channelId: { userId: currentUser.id, channelId: params.channelId } },
    update: {},
    create: { userId: currentUser.id, channelId: params.channelId },
  });

  return reply.status(201).send({ subscription });
});

app.delete("/groups/:groupId/channels/:channelId/subscribe", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(channelParamsSchema, request.params);

  await requireGroupMembership(prisma, currentUser.id, params.groupId);

  const existing = await prisma.channelSubscription.findUnique({
    where: { userId_channelId: { userId: currentUser.id, channelId: params.channelId } },
  });

  if (!existing) {
    return reply.status(404).send({ error: "Not subscribed", code: "NOT_FOUND" });
  }

  await prisma.channelSubscription.delete({
    where: { userId_channelId: { userId: currentUser.id, channelId: params.channelId } },
  });
  await dropLostChannelAccess(currentUser.id, params.groupId);

  return reply.status(204).send();
});

// PUT /groups/:groupId/channels/:channelId/tags — set tag assignments for a channel (admin+)
const channelTagsBodySchema = z.object({
  tagIds: z.array(schemas.id),
});

app.put("/groups/:groupId/channels/:channelId/tags", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(channelParamsSchema, request.params);
  const body = await validateRequest(channelTagsBodySchema, request.body);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const channel = await prisma.channel.findFirst({
    where: { id: params.channelId, groupId: params.groupId },
  });
  if (!channel) {
    return reply.status(404).send({ error: "Channel not found", code: "NOT_FOUND" });
  }

  // Validate all tagIds belong to this group
  if (body.tagIds.length > 0) {
    const tags = await prisma.tag.findMany({
      where: { id: { in: body.tagIds }, groupId: params.groupId },
      select: { id: true },
    });
    if (tags.length !== body.tagIds.length) {
      return reply.status(400).send({ error: "One or more tags not found in this group", code: "INVALID_TAGS" });
    }
  }

  const updated = await prisma.channel.update({
    where: { id: params.channelId },
    data: {
      tags: { set: body.tagIds.map((id) => ({ id })) },
    },
    include: { tags: { select: { id: true, name: true, color: true } } },
  });

  return reply.send({ tags: updated.tags });
});

// PATCH /groups/:groupId/channels/:channelId — rename a channel (admin+)
const renameChannelBodySchema = z.object({
  name: z.string().min(1).max(32).regex(/^[a-z0-9-]+$/, "Name must be lowercase letters, numbers, or hyphens"),
});

app.patch("/groups/:groupId/channels/:channelId", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(channelParamsSchema, request.params);
  const body = await validateRequest(renameChannelBodySchema, request.body);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const channel = await prisma.channel.findFirst({
    where: { id: params.channelId, groupId: params.groupId },
  });
  if (!channel) {
    return reply.status(404).send({ error: "Channel not found", code: "NOT_FOUND" });
  }

  const updated = await prisma.channel.update({
    where: { id: params.channelId },
    data: { name: body.name },
    select: { id: true, name: true, isInviteOnly: true, isGeneral: true },
  });

  return reply.send({ channel: updated });
});

// DELETE /groups/:groupId/channels/:channelId — delete a channel (admin+, non-general only)
app.delete("/groups/:groupId/channels/:channelId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(channelParamsSchema, request.params);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const channel = await prisma.channel.findFirst({
    where: { id: params.channelId, groupId: params.groupId },
  });
  if (!channel) {
    return reply.status(404).send({ error: "Channel not found", code: "NOT_FOUND" });
  }
  if (channel.isGeneral) {
    return reply.status(400).send({ error: "Cannot delete the general channel", code: "CANNOT_DELETE_GENERAL" });
  }

  await prisma.channel.delete({ where: { id: params.channelId } });

  return reply.status(204).send();
});

app.get("/groups/:groupId/channels/:channelId/messages", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(channelParamsSchema, request.params);
  const query = await validateRequest(channelMessagesQuerySchema, request.query);

  await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);

  let cursorFilter: object | undefined;
  if (query.before) {
    const ref = await prisma.message.findFirst({
      where: { id: query.before, channelId: params.channelId },
      select: { createdAt: true },
    });
    if (ref) {
      cursorFilter = { createdAt: { lt: ref.createdAt } };
    }
  }

  const raw = await prisma.message.findMany({
    where: { channelId: params.channelId, ...cursorFilter },
    orderBy: { createdAt: "desc" },
    take: query.limit + 1,
    include: {
      user: { select: { id: true, name: true, avatarUrl: true } },
      reactions: { select: { userId: true, emoji: true } },
      replyTo: { select: { id: true, content: true, user: { select: { id: true, name: true } } } },
    },
  });

  const hasMore = raw.length > query.limit;
  const messages = raw.slice(0, query.limit).reverse();

  return reply.send({ messages, hasMore });
});

// POST /groups/:groupId/channels/:channelId/read — mark channel as read for the current user
app.post("/groups/:groupId/channels/:channelId/read", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(channelParamsSchema, request.params);

  await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);

  await prisma.channelReadState.upsert({
    where: { userId_channelId: { userId: currentUser.id, channelId: params.channelId } },
    create: { userId: currentUser.id, channelId: params.channelId, lastReadAt: new Date() },
    update: { lastReadAt: new Date() },
  });

  return reply.status(204).send();
});

// DELETE /groups/:groupId/channels/:channelId/messages/:messageId — delete own message only
const messageParamsSchema = z.object({
  groupId: schemas.id,
  channelId: schemas.id,
  messageId: schemas.id,
});

app.delete("/groups/:groupId/channels/:channelId/messages/:messageId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(messageParamsSchema, request.params);

  await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);

  const message = await prisma.message.findFirst({
    where: { id: params.messageId, channelId: params.channelId },
  });
  if (!message) {
    return reply.status(404).send({ error: "Message not found", code: "NOT_FOUND" });
  }

  if (message.userId !== currentUser.id) {
    return reply.status(403).send({ error: "You can only delete your own messages", code: "FORBIDDEN" });
  }

  await prisma.message.delete({ where: { id: params.messageId } });

  chatIo?.to(`channel:${params.channelId}`).emit("channel:message:deleted", {
    messageId: params.messageId,
    channelId: params.channelId,
  });

  return reply.status(204).send();
});

// PATCH /groups/:groupId/channels/:channelId/messages/:messageId — edit own message
const editMessageBodySchema = z.object({
  content: z.string().min(1).max(2000),
});

app.patch("/groups/:groupId/channels/:channelId/messages/:messageId", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(messageParamsSchema, request.params);
  const body = await validateRequest(editMessageBodySchema, request.body);

  await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);

  const message = await prisma.message.findFirst({
    where: { id: params.messageId, channelId: params.channelId },
  });
  if (!message) {
    return reply.status(404).send({ error: "Message not found", code: "NOT_FOUND" });
  }
  if (message.userId !== currentUser.id) {
    return reply.status(403).send({ error: "Cannot edit another user's message", code: "FORBIDDEN" });
  }

  const updated = await prisma.message.update({
    where: { id: params.messageId },
    data: { content: body.content.trim() },
    include: { user: { select: { id: true, name: true, avatarUrl: true } } },
  });

  chatIo?.to(`channel:${params.channelId}`).emit("channel:message:edited", {
    messageId: params.messageId,
    channelId: params.channelId,
    content: updated.content,
    updatedAt: updated.updatedAt.toISOString(),
  });

  return reply.send({ message: updated });
});

// POST /groups/:groupId/channels/:channelId/messages/:messageId/pin — toggle pin (admin+)
app.post("/groups/:groupId/channels/:channelId/messages/:messageId/pin", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(messageParamsSchema, request.params);

  const { membership } = await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);
  const isAdminOrOwner = membership.role === "owner" || membership.role === "admin";
  if (!isAdminOrOwner) {
    return reply.status(403).send({ error: "Admin or owner required", code: "FORBIDDEN" });
  }

  const message = await prisma.message.findFirst({
    where: { id: params.messageId, channelId: params.channelId },
    include: { user: { select: { id: true, name: true, avatarUrl: true } } },
  });
  if (!message) {
    return reply.status(404).send({ error: "Message not found", code: "NOT_FOUND" });
  }

  const updated = await prisma.message.update({
    where: { id: params.messageId },
    data: { pinned: !message.pinned },
    include: { user: { select: { id: true, name: true, avatarUrl: true } } },
  });

  chatIo?.to(`channel:${params.channelId}`).emit("channel:message:pinned", {
    messageId: params.messageId,
    channelId: params.channelId,
    pinned: updated.pinned,
  });

  return reply.send({ message: updated });
});

// POST /groups/:groupId/channels/:channelId/messages/:messageId/react — toggle emoji reaction
const reactBodySchema = z.object({
  emoji: z.string().min(1).max(8),
});

app.post("/groups/:groupId/channels/:channelId/messages/:messageId/react", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(messageParamsSchema, request.params);
  const body = await validateRequest(reactBodySchema, request.body);

  await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);

  const message = await prisma.message.findFirst({
    where: { id: params.messageId, channelId: params.channelId },
  });
  if (!message) {
    return reply.status(404).send({ error: "Message not found", code: "NOT_FOUND" });
  }

  const existing = await prisma.messageReaction.findUnique({
    where: { messageId_userId_emoji: { messageId: params.messageId, userId: currentUser.id, emoji: body.emoji } },
  });

  if (existing) {
    await prisma.messageReaction.delete({ where: { id: existing.id } });
    chatIo?.to(`channel:${params.channelId}`).emit("channel:message:unreact", {
      messageId: params.messageId,
      channelId: params.channelId,
      userId: currentUser.id,
      emoji: body.emoji,
    });
    return reply.send({ action: "removed", emoji: body.emoji });
  } else {
    await prisma.messageReaction.create({
      data: { messageId: params.messageId, userId: currentUser.id, emoji: body.emoji },
    });
    chatIo?.to(`channel:${params.channelId}`).emit("channel:message:react", {
      messageId: params.messageId,
      channelId: params.channelId,
      userId: currentUser.id,
      emoji: body.emoji,
    });
    return reply.send({ action: "added", emoji: body.emoji });
  }
});

// GET /groups/:groupId/channels/:channelId/subscribers
// Admins: always allowed. Members: allowed if channel is invite-only and they are subscribed.
app.get("/groups/:groupId/channels/:channelId/subscribers", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(channelParamsSchema, request.params);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  const isAdminOrOwner = membership.role === "owner" || membership.role === "admin";

  const channel = await prisma.channel.findFirst({
    where: { id: params.channelId, groupId: params.groupId },
  });
  if (!channel) {
    return reply.status(404).send({ error: "Channel not found", code: "NOT_FOUND" });
  }

  if (!isAdminOrOwner) {
    if (!channel.isInviteOnly) {
      return reply.status(403).send({ error: "Admin or owner required", code: "FORBIDDEN" });
    }
    const sub = await prisma.channelSubscription.findUnique({
      where: { userId_channelId: { userId: currentUser.id, channelId: params.channelId } },
    });
    if (!sub) {
      return reply.status(403).send({ error: "Not a member of this channel", code: "FORBIDDEN" });
    }
  }

  const subscriptions = await prisma.channelSubscription.findMany({
    where: { channelId: params.channelId },
    include: { user: { select: { id: true, name: true, avatarUrl: true } } },
  });

  return reply.send({ subscribers: subscriptions.map((s) => s.user), isAdmin: isAdminOrOwner });
});

// PUT /groups/:groupId/channels/:channelId/subscribers/:userId — add subscriber (admin+)
const subscriberParamsSchema = z.object({
  groupId: schemas.id,
  channelId: schemas.id,
  userId: schemas.id,
});

app.put("/groups/:groupId/channels/:channelId/subscribers/:userId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(subscriberParamsSchema, request.params);

  const { membership } = await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);
  const isAdminOrOwner = membership.role === "owner" || membership.role === "admin";
  if (!isAdminOrOwner) {
    return reply.status(403).send({ error: "Admin or owner required", code: "FORBIDDEN" });
  }

  const targetMembership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
  });
  if (!targetMembership || targetMembership.status !== "active") {
    return reply.status(400).send({ error: "User is not an active group member", code: "BAD_REQUEST" });
  }

  await prisma.channelSubscription.upsert({
    where: { userId_channelId: { userId: params.userId, channelId: params.channelId } },
    create: { userId: params.userId, channelId: params.channelId },
    update: {},
  });

  return reply.status(204).send();
});

// DELETE /groups/:groupId/channels/:channelId/subscribers/:userId — remove subscriber (admin+)
app.delete("/groups/:groupId/channels/:channelId/subscribers/:userId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(subscriberParamsSchema, request.params);

  const { membership } = await requireChannelAccess(prisma, currentUser.id, params.groupId, params.channelId);
  const isAdminOrOwner = membership.role === "owner" || membership.role === "admin";
  if (!isAdminOrOwner) {
    return reply.status(403).send({ error: "Admin or owner required", code: "FORBIDDEN" });
  }

  await prisma.channelSubscription.deleteMany({
    where: { channelId: params.channelId, userId: params.userId },
  });
  await dropLostChannelAccess(params.userId, params.groupId);

  return reply.status(204).send();
});
