import { z } from "zod";
import { app } from "../app.js";
import { cache, prisma } from "../clients.js";
import { queueCalendarSync } from "../jobs/calendarSync.js";
import { cancelEventStartNotification, scheduleEventStartNotification } from "../jobs/eventReminders.js";
import { notificationQueue } from "../jobs/notificationQueue.js";
import { forgetCachedEvent } from "../lib/eventCache.js";
import { getGroupMediaSettings, getGroupMediaUsedBytes, isMediaUploadGloballyEnabled } from "../lib/mediaStorage.js";
import { parseMentionedUsers } from "../lib/mentions.js";
import { updateEventParamsSchema } from "../lib/params.js";
import { assertTagsInGroup } from "../lib/tags.js";
import { sanitizeNotifText } from "../lib/text.js";
import { deleteEventFiles, MEDIA_GROUP_DEFAULT_LIMIT_BYTES } from "../lib/upload.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { canAccessEvent, requireGroupMembership } from "../middleware/authorization.js";

const listEventsQuerySchema = z.object({
  groupId: schemas.id,
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

const createEventBodySchema = z.object({
  groupId: schemas.id,
  title: schemas.title,
  details: schemas.details,
  dateTime: schemas.dateTime,
  endsAt: z.string().datetime().optional(),
  isPrivate: z.boolean().optional(),
  maxAttendees: z.number().int().positive().optional(),
  location: z.string().max(200).optional(),
  tagIds: z.array(schemas.id).max(3, "You can add up to 3 tags per event").optional(),
}).strict();

const updateEventBodySchema = z.object({
  title: schemas.title.optional(),
  details: schemas.details.nullable(),
  dateTime: schemas.dateTime.optional(),
  endsAt: z.string().datetime().nullable().optional(),
  isPrivate: z.boolean().optional(),
  maxAttendees: z.number().int().positive().nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  tagIds: z.array(schemas.id).max(3, "You can add up to 3 tags per event").optional(),
}).strict();

app.get("/events/:id", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { id } = request.params as { id: string };

  const eventCacheKey = `cache:event:${id}:${currentUser.id}`;
  const cachedEvent = await cache.get<{ event: { groupId: string } }>(eventCacheKey);
  if (cachedEvent) {
    const membership = await prisma.membership.findUnique({
      where: { userId_groupId: { userId: currentUser.id, groupId: cachedEvent.event.groupId } },
      select: { status: true },
    });
    if (!membership || membership.status !== "active") {
      await cache.del(eventCacheKey);
      return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
    }
    reply.header("Cache-Control", "private, no-cache");
    return reply.send(cachedEvent);
  }

  const event = await prisma.event.findUnique({
    where: { id },
    include: {
      tags: true,
      rsvps: true,
      invites: { where: { userId: currentUser.id } },
      ratings: { select: { value: true, userId: true } },
    },
  });

  if (!event) {
    return reply.status(404).send({ error: "Event not found" });
  }

  const membership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: currentUser.id, groupId: event.groupId } },
  });

  if (!membership || membership.status !== "active") {
    return reply.status(403).send({ error: "Access denied" });
  }

  const isAdmin = ["owner", "admin"].includes(membership.role);
  const isCreator = event.createdById === currentUser.id;
  const isInvited = event.invites.some((invite) => invite.userId === currentUser.id);

  if (!isAdmin && !isCreator && event.isPrivate && !isInvited) {
    return reply.status(403).send({ error: "Access denied" });
  }

  const avgRating = event.ratings.length > 0
    ? Math.round((event.ratings.reduce((s, r) => s + r.value, 0) / event.ratings.length) * 10) / 10
    : null;
  const myRating = event.ratings.find((r) => r.userId === currentUser.id)?.value ?? null;

  // Attach media upload capability info so the frontend can show/hide the upload button
  const [groupSettings, globalEnabled, groupUsedBytes] = await Promise.all([
    getGroupMediaSettings(event.groupId),
    isMediaUploadGloballyEnabled(),
    getGroupMediaUsedBytes(event.groupId),
  ]);
  const groupLimitBytes = Number(groupSettings?.mediaStorageLimitBytes ?? MEDIA_GROUP_DEFAULT_LIMIT_BYTES);
  const mediaUpload = {
    enabled: globalEnabled && (groupSettings?.mediaUploadEnabled ?? false),
    canUpload: globalEnabled && (groupSettings?.mediaUploadEnabled ?? false) &&
      (groupSettings?.mediaUploadNonAdminEnabled || isAdmin),
    usedBytes: groupUsedBytes,
    limitBytes: groupLimitBytes,
  };

  const eventResult = { event: { ...event, avgRating, myRating, ratingCount: event.ratings.length }, isAdmin, isCreator, mediaUpload };
  reply.header("Cache-Control", "private, no-cache");
  await cache.setTracked(eventCacheKey, `cache:event:${id}:keys`, eventResult, 20);
  return reply.send(eventResult);
});

app.get("/events", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const query = await validateRequest(listEventsQuerySchema, request.query);

  const membership = await requireGroupMembership(
    prisma,
    currentUser.id,
    query.groupId
  );

  const eventsCacheKey = `cache:events:${query.groupId}:${currentUser.id}:${query.from ?? ""}:${query.to ?? ""}`;
  const cachedEvents = await cache.get(eventsCacheKey);
  if (cachedEvents) {
    reply.header("Cache-Control", "private, no-cache");
    return reply.send(cachedEvents); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
  }

  const events = await prisma.event.findMany({
    where: {
      groupId: query.groupId,
      dateTime: {
        gte: query.from ? new Date(query.from) : undefined,
        lte: query.to ? new Date(query.to) : undefined,
      },
    },
    orderBy: { dateTime: "asc" },
    include: {
      tags: true,
      rsvps: { select: { status: true } },
      invites: { where: { userId: currentUser.id }, select: { userId: true } },
      _count: { select: { ratings: true } },
      ratings: { where: { userId: currentUser.id }, select: { value: true } },
    },
  });

  const filteredEvents = events.filter((event) => {
    const isAdmin = ["owner", "admin"].includes(membership.role);
    if (isAdmin || event.createdById === currentUser.id) {
      return true;
    }
    if (!event.isPrivate) {
      return true;
    }
    return event.invites.some((invite) => invite.userId === currentUser.id);
  });

  const eventsWithRatings = filteredEvents.map((event) => {
    const myRating = event.ratings[0]?.value ?? null;
    return { ...event, avgRating: null, myRating, ratingCount: event._count.ratings };
  });

  const eventsResult = { events: eventsWithRatings };
  reply.header("Cache-Control", "private, no-cache");
  await cache.setTracked(eventsCacheKey, `cache:events:${query.groupId}:keys`, eventsResult, 20);
  return reply.send(eventsResult); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
});

app.post("/events", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(createEventBodySchema, request.body);

  await requireGroupMembership(prisma, currentUser.id, body.groupId);
  await assertTagsInGroup(prisma, body.groupId, body.tagIds);

  const event = await prisma.event.create({
    data: {
      groupId: body.groupId,
      createdById: currentUser.id,
      title: body.title,
      details: body.details,
      dateTime: new Date(body.dateTime),
      endsAt: body.endsAt ? new Date(body.endsAt) : undefined,
      isPrivate: body.isPrivate ?? false,
      maxAttendees: body.maxAttendees,
      location: body.location,
      tags: body.tagIds
        ? {
            connect: body.tagIds.map((id: string) => ({ id })),
          }
        : undefined,
    },
    include: {
      tags: true,
      rsvps: true,
    },
  });

  if (!event.isPrivate) {
    await notificationQueue.add("fanout", {
      type: "event_created",
      groupId: body.groupId,
      actorUserId: currentUser.id,
      eventId: event.id,
      tagIds: event.tags.map((tag) => tag.id),
      title: sanitizeNotifText(`New event: ${event.title}`),
      body: sanitizeNotifText(`${currentUser.name} created an event in your group.`),
      url: `/events/${event.id}`,
    }, { jobId: `event_created_${event.id}` });
  }

  await cache.delSet(`cache:events:${body.groupId}:keys`);
  await queueCalendarSync(body.groupId, "event_created", event.id);
  await scheduleEventStartNotification(event);

  if (body.details) {
    const mentioned = await parseMentionedUsers(body.details, body.groupId, currentUser.id);
    const actorLabel = currentUser.username ? `@${currentUser.username}` : currentUser.name;
    for (const target of mentioned) {
      await notificationQueue.add("fanout", {
        type: "mention",
        groupId: body.groupId,
        actorUserId: currentUser.id,
        eventId: event.id,
        recipientUserIds: [target.id],
        title: sanitizeNotifText(`${actorLabel} mentioned you`),
        body: sanitizeNotifText(body.details.slice(0, 140)),
        url: `/events/${event.id}`,
      });
    }
  }

  return reply.status(201).send({ event });
});

/** Says what moved, since a new time or place is what people need to know. */
function describeEventChange(
  actor: string,
  before: { dateTime: Date; location: string | null },
  after: { dateTime: Date; location: string | null }
): string {
  const parts: string[] = [];
  if (before.dateTime.getTime() !== after.dateTime.getTime()) parts.push("the time");
  if ((before.location ?? "") !== (after.location ?? "")) parts.push("the location");
  return parts.length > 0 ? `${actor} changed ${parts.join(" and ")}.` : `${actor} updated event details.`;
}

app.patch("/events/:id", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  const body = await validateRequest(updateEventBodySchema, request.body);

  const access = await canAccessEvent(prisma, params.id, currentUser.id);
  if (!access.isAdmin && !access.isCreator) {
    return reply.status(403).send({
      error: "Only event creator or admin can update events",
      code: "FORBIDDEN",
    });
  }
  await assertTagsInGroup(prisma, access.event.groupId, body.tagIds);

  const event = await prisma.event.update({
    where: { id: params.id },
    data: {
      title: body.title,
      details: body.details,
      dateTime: body.dateTime ? new Date(body.dateTime) : undefined,
      endsAt: body.endsAt !== undefined ? (body.endsAt ? new Date(body.endsAt) : null) : undefined,
      isPrivate: body.isPrivate,
      maxAttendees: body.maxAttendees,
      location: body.location,
      tags: body.tagIds
        ? {
            set: body.tagIds.map((id: string) => ({ id })),
          }
        : undefined,
    },
    include: {
      tags: true,
      rsvps: true,
      invites: true,
    },
  });

  const changedFanoutBase = {
    type: "event_changed" as const,
    groupId: access.event.groupId,
    actorUserId: currentUser.id,
    eventId: event.id,
    tagIds: event.tags.map((tag) => tag.id),
    title: sanitizeNotifText(`Event updated: ${event.title}`),
    body: sanitizeNotifText(describeEventChange(currentUser.name, access.event, event)),
    url: `/events/${event.id}`,
  };

  if (event.isPrivate) {
    const inviteeIds = event.invites.map((inv) => inv.userId);
    if (inviteeIds.length > 0) {
      await notificationQueue.add("fanout", { ...changedFanoutBase, recipientUserIds: inviteeIds }, { jobId: `event_changed_${event.id}_${event.updatedAt.getTime()}` });
    }
  } else {
    await notificationQueue.add("fanout", changedFanoutBase, { jobId: `event_changed_${event.id}_${event.updatedAt.getTime()}` });
  }

  await queueCalendarSync(access.event.groupId, "event_updated", event.id);
  if (body.dateTime) {
    await scheduleEventStartNotification({ id: event.id, groupId: access.event.groupId, title: event.title, dateTime: event.dateTime });
  }

  await forgetCachedEvent(params.id, access.event.groupId);
  return reply.send({ event });
});

app.delete("/events/:id", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);

  const access = await canAccessEvent(prisma, params.id, currentUser.id);
  if (!access.isAdmin && !access.isCreator) {
    return reply.status(403).send({
      error: "Only event creator or admin can delete events",
      code: "FORBIDDEN",
    });
  }

  // Collected first: these rows go away with the event
  const going = await prisma.rSVP.findMany({
    where: { eventId: params.id, status: { in: ["yes", "maybe"] } },
    select: { userId: true },
  });
  const affected = [...new Set([...going.map((r) => r.userId), ...access.event.invites.map((i) => i.userId)])];

  await prisma.event.delete({ where: { id: params.id } });
  if (affected.length > 0 && access.event.dateTime > new Date()) {
    await notificationQueue.add("fanout", {
      type: "event_changed",
      groupId: access.event.groupId,
      actorUserId: currentUser.id,
      recipientUserIds: affected,
      title: sanitizeNotifText(`Event cancelled: ${access.event.title}`),
      body: sanitizeNotifText(`${currentUser.name} deleted this event.`),
      url: `/groups/${access.event.groupId}`,
    });
  }
  deleteEventFiles(params.id);
  await cancelEventStartNotification(params.id);
  await queueCalendarSync(access.event.groupId, "event_deleted", params.id);
  await forgetCachedEvent(params.id, access.event.groupId);
  return reply.status(204).send();
});
