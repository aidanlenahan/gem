import { z } from "zod";
import { app } from "../app.js";
import { prisma, redis } from "../clients.js";
import { queueCalendarSync } from "../jobs/calendarSync.js";
import { notificationQueue } from "../jobs/notificationQueue.js";
import { AppError } from "../lib/errors.js";
import { forgetCachedEvent } from "../lib/eventCache.js";
import { updateEventParamsSchema } from "../lib/params.js";
import { sanitizeNotifText } from "../lib/text.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { canAccessEvent, requireGroupMembership } from "../middleware/authorization.js";

const rsvpBodySchema = z.object({
  status: schemas.rsvpStatus,
  expectedUpdatedAt: z.string().datetime().optional(),
});

const rsvpParamsSchema = z.object({
  id: schemas.id,
  userId: schemas.id,
});

const inviteBodySchema = z.object({
  userId: schemas.id,
});

const eventRatingBodySchema = z.object({
  value: z.number().int().min(1).max(5),
});

const eventTagsBodySchema = z.object({
  tagIds: z.array(schemas.id).max(3, "You can add up to 3 tags per event"),
});

/**
 * Sets one person's RSVP. A "yes" is refused once the event is full; the event row
 * is locked so two people can't take the last spot together.
 */
async function saveRsvp(input: {
  eventId: string;
  userId: string;
  status: "yes" | "no" | "maybe";
  expectedUpdatedAt?: string;
}) {
  const { eventId, userId, status, expectedUpdatedAt } = input;
  return prisma.$transaction(async (tx) => {
    const [event] = await tx.$queryRaw<Array<{ maxAttendees: number | null }>>`
      SELECT "maxAttendees" FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
    if (!event) throw new AppError(404, "Event not found", "NOT_FOUND");

    const where = { eventId_userId: { eventId, userId } };
    const existing = await tx.rSVP.findUnique({ where });
    if (existing && expectedUpdatedAt && existing.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      return { conflict: existing.updatedAt.toISOString() } as const;
    }

    if (status === "yes" && existing?.status !== "yes" && event.maxAttendees !== null) {
      const going = await tx.rSVP.count({ where: { eventId, status: "yes" } });
      if (going >= event.maxAttendees) {
        throw new AppError(409, `This event is full (${event.maxAttendees} going).`, "EVENT_FULL");
      }
    }

    const rsvp = await tx.rSVP.upsert({
      where,
      create: { eventId, userId, status },
      update: { status },
    });
    return { rsvp, previousStatus: existing?.status ?? null } as const;
  });
}

const rsvpConflict = (latestUpdatedAt: string) => ({
  error: "RSVP was modified by another request. Refresh and try again.",
  code: "RSVP_CONFLICT",
  latestUpdatedAt,
});

app.post("/events/:id/rsvps", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  const body = await validateRequest(rsvpBodySchema, request.body);
  const access = await canAccessEvent(prisma, params.id, currentUser.id);

  // Per-user-per-group rate limit: 3 RSVPs per minute
  const rsvpRateKey = `rsvp_rate:${currentUser.id}:${access.event.groupId}`;
  const rsvpCount = await redis.incr(rsvpRateKey);
  if (rsvpCount === 1) await redis.expire(rsvpRateKey, 60);
  if (rsvpCount > 3) {
    return reply.status(429).send({
      error: "You're changing your RSVP too quickly. Wait a moment and try again.",
      code: "RSVP_RATE_LIMITED",
    });
  }

  const result = await saveRsvp({ eventId: params.id, userId: currentUser.id, ...body });
  if ("conflict" in result) return reply.status(409).send(rsvpConflict(result.conflict!));
  await forgetCachedEvent(params.id, access.event.groupId);

  if (body.status === "yes" && result.previousStatus !== "yes") {
    await notificationQueue.add("fanout", {
      type: "rsvp_update",
      groupId: access.event.groupId,
      actorUserId: currentUser.id,
      eventId: params.id,
      title: sanitizeNotifText(`RSVP on ${access.event.title}`),
      body: sanitizeNotifText(`${currentUser.name} is going.`),
      url: `/events/${params.id}`,
    }, { jobId: `rsvp_update_${params.id}_${currentUser.id}_${Date.now()}` });
  }

  return reply.status(201).send({ rsvp: result.rsvp });
});

app.patch("/events/:id/rsvps/:userId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(rsvpParamsSchema, request.params);
  const body = await validateRequest(rsvpBodySchema, request.body);

  const access = await canAccessEvent(prisma, params.id, currentUser.id);
  if (!access.isAdmin && params.userId !== currentUser.id) {
    return reply.status(403).send({
      error: "Only admins can update other users' RSVPs",
      code: "FORBIDDEN",
    });
  }

  const target = await prisma.rSVP.findUnique({
    where: { eventId_userId: { eventId: params.id, userId: params.userId } },
    select: { user: { select: { name: true } } },
  });
  if (!target) {
    return reply.status(404).send({ error: "RSVP not found", code: "NOT_FOUND" });
  }

  const result = await saveRsvp({ eventId: params.id, userId: params.userId, ...body });
  if ("conflict" in result) return reply.status(409).send(rsvpConflict(result.conflict!));
  await forgetCachedEvent(params.id, access.event.groupId);

  await notificationQueue.add("fanout", {
    type: "rsvp_update",
    groupId: access.event.groupId,
    actorUserId: currentUser.id,
    eventId: params.id,
    title: sanitizeNotifText(`RSVP updated on ${access.event.title}`),
    body: sanitizeNotifText(`${target.user.name} changed their RSVP to ${body.status}.`),
    url: `/events/${params.id}`,
  });
  return reply.send({ rsvp: result.rsvp });
});

app.get("/events/:id/attendance", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);

  await canAccessEvent(prisma, params.id, currentUser.id);

  const event = await prisma.event.findUnique({
    where: { id: params.id },
    include: {
      rsvps: {
        include: {
          user: {
            select: { id: true, name: true, avatarUrl: true },
          },
        },
      },
    },
  });

  if (!event) {
    return reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
  }

  const counts = event.rsvps.reduce(
    (acc, rsvp) => {
      if (rsvp.status === "yes") acc.yes += 1;
      if (rsvp.status === "no") acc.no += 1;
      if (rsvp.status === "maybe") acc.maybe += 1;
      return acc;
    },
    { yes: 0, no: 0, maybe: 0 }
  );

  return reply.send({
    eventId: event.id,
    counts,
    attendees: event.rsvps,
  });
});

app.post("/events/:id/invites", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  const body = await validateRequest(inviteBodySchema, request.body);

  const access = await canAccessEvent(prisma, params.id, currentUser.id);
  if (!access.isAdmin && !access.isCreator) {
    return reply.status(403).send({
      error: "Only event creator or admin can invite users",
      code: "FORBIDDEN",
    });
  }

  await requireGroupMembership(prisma, body.userId, access.event.groupId);
  if (body.userId === currentUser.id) {
    return reply.status(400).send({
      error: "Cannot invite yourself",
      code: "BAD_REQUEST",
    });
  }

  const invite = await prisma.eventInvite.upsert({
    where: {
      eventId_userId: {
        eventId: params.id,
        userId: body.userId,
      },
    },
    update: {
      invitedById: currentUser.id,
    },
    create: {
      eventId: params.id,
      userId: body.userId,
      invitedById: currentUser.id,
    },
  });

  await notificationQueue.add("fanout", {
    type: "invite",
    groupId: access.event.groupId,
    actorUserId: currentUser.id,
    eventId: params.id,
    recipientUserIds: [body.userId],
    title: sanitizeNotifText(`${currentUser.name} invited you`),
    body: sanitizeNotifText(`"${access.event.title}"`),
    url: `/events/${params.id}`,
  }, { jobId: `invite_${params.id}_${body.userId}_${Date.now()}` });

  await queueCalendarSync(access.event.groupId, "event_invite_changed", params.id);
  await forgetCachedEvent(params.id, access.event.groupId);

  return reply.status(201).send({ invite });
});

app.get("/events/:id/invites", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  const access = await canAccessEvent(prisma, params.id, currentUser.id);

  if (!access.isAdmin && !access.isCreator && !access.hasInvite) {
    return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
  }

  const invites = await prisma.eventInvite.findMany({
    where: { eventId: params.id },
    include: {
      invitedUser: {
        select: { id: true, name: true, avatarUrl: true },
      },
      invitedBy: {
        select: { id: true, name: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  return reply.send({ invites });
});

app.delete("/events/:id/invites/:userId", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(
    z.object({ id: schemas.id, userId: schemas.id }),
    request.params
  );

  const access = await canAccessEvent(prisma, params.id, currentUser.id);
  if (!access.isAdmin && !access.isCreator) {
    return reply.status(403).send({
      error: "Only event creator or admin can remove invites",
      code: "FORBIDDEN",
    });
  }

  await prisma.eventInvite.deleteMany({
    where: { eventId: params.id, userId: params.userId },
  });

  await queueCalendarSync(access.event.groupId, "event_invite_changed", params.id);
  await forgetCachedEvent(params.id, access.event.groupId);

  return reply.status(204).send();
});

// ============================================================================
// Event Rating Routes
// ============================================================================

// GET /events/:id/ratings — get aggregate rating + current user's rating
app.get("/events/:id/ratings", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);

  await canAccessEvent(prisma, params.id, currentUser.id);

  const ratings = await prisma.eventRating.findMany({
    where: { eventId: params.id },
    select: { value: true, userId: true },
  });

  const avgRating = ratings.length > 0
    ? Math.round((ratings.reduce((s, r) => s + r.value, 0) / ratings.length) * 10) / 10
    : null;
  const myRating = ratings.find((r) => r.userId === currentUser.id)?.value ?? null;

  return reply.send({ avgRating, myRating, ratingCount: ratings.length });
});

// POST /events/:id/ratings — upsert current user's rating (1-5 stars)
app.post("/events/:id/ratings", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  const body = await validateRequest(eventRatingBodySchema, request.body);

  const access = await canAccessEvent(prisma, params.id, currentUser.id);

  const rating = await prisma.eventRating.upsert({
    where: { eventId_userId: { eventId: params.id, userId: currentUser.id } },
    create: { eventId: params.id, userId: currentUser.id, value: body.value },
    update: { value: body.value },
  });

  await forgetCachedEvent(params.id, access.event.groupId);
  return reply.send({ rating });
});

// PATCH /events/:id/tags — any group member can set tags on an event (existing tags only)
app.patch("/events/:id/tags", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  const body = await validateRequest(eventTagsBodySchema, request.body);

  const access = await canAccessEvent(prisma, params.id, currentUser.id);

  // Validate all tagIds belong to the event's group
  if (body.tagIds.length > 0) {
    const validTags = await prisma.tag.findMany({
      where: { id: { in: body.tagIds }, groupId: access.event.groupId },
      select: { id: true },
    });
    if (validTags.length !== body.tagIds.length) {
      return reply.status(400).send({ error: "One or more tags do not belong to this group", code: "INVALID_TAG" });
    }
  }

  const event = await prisma.event.update({
    where: { id: params.id },
    data: {
      tags: { set: body.tagIds.map((id: string) => ({ id })) },
    },
    include: { tags: true },
  });

  await forgetCachedEvent(params.id, access.event.groupId);
  return reply.send({ event });
});
