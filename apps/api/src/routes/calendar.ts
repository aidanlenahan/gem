import { randomBytes } from "crypto";
import { z } from "zod";
import { app } from "../app.js";
import { prisma } from "../clients.js";
import { calendarWebhookSecret } from "../config.js";
import { getCalendarSyncMeta, queueCalendarSync } from "../jobs/calendarSync.js";
import { buildGoogleCalendarLink, buildIcsCalendar } from "../lib/calendar.js";
import { buildCalendarFeedUrl, buildUserCalendarFeedUrl } from "../lib/links.js";
import { groupIdParamsSchema, updateEventParamsSchema } from "../lib/params.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import {
  canAccessEvent,
  isAdminRole,
  requireGroupMembership,
  requireRole,
  visibleEventWhere,
} from "../middleware/authorization.js";

const calendarGroupParamsSchema = z.object({
  groupId: schemas.id,
});

const calendarSyncWebhookBodySchema = z.object({
  groupId: schemas.id,
  eventId: schemas.id.optional(),
  reason: z
    .enum([
      "manual",
      "event_created",
      "event_updated",
      "event_deleted",
      "event_invite_changed",
    ])
    .default("manual"),
});

function formatHttpDate(date: Date) {
  return date.toUTCString();
}

async function buildCalendarFeedResponse(groupId: string, groupName: string) {
  const events = await prisma.event.findMany({
    where: {
      groupId,
      isPrivate: false,
    },
    orderBy: { dateTime: "asc" },
    select: {
      id: true,
      title: true,
      details: true,
      dateTime: true,
      endsAt: true,
      location: true,
      updatedAt: true,
    },
  });

  const ics = buildIcsCalendar(events, {
    calendarName: `GEM - ${groupName}`,
    webBaseUrl: process.env.WEB_BASE_URL,
  });

  const syncMeta = await getCalendarSyncMeta(groupId);
  const latestUpdatedAt = events.reduce<Date | null>((latest, event) => {
    if (!latest || event.updatedAt > latest) {
      return event.updatedAt;
    }
    return latest;
  }, null);

  return {
    ics,
    syncMeta,
    latestUpdatedAt,
  };
}

// ============================================================================
// Calendar Routes (Phase 8)
// ============================================================================

app.get("/events/:id/calendar.ics", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  await canAccessEvent(prisma, params.id, currentUser.id);

  const event = await prisma.event.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      groupId: true,
      title: true,
      details: true,
      dateTime: true,
      endsAt: true,
      location: true,
      updatedAt: true,
    },
  });

  if (!event) {
    return reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
  }

  const ics = buildIcsCalendar(
    [
      {
        id: event.id,
        title: event.title,
        details: event.details,
        dateTime: event.dateTime,
        endsAt: event.endsAt,
        location: event.location,
        updatedAt: event.updatedAt,
      },
    ],
    {
      calendarName: `GEM - ${event.title}`,
      webBaseUrl: process.env.WEB_BASE_URL,
    }
  );

  const syncMeta = await getCalendarSyncMeta(event.groupId);

  reply.header("Content-Type", "text/calendar; charset=utf-8");
  reply.header(
    "Content-Disposition",
    `inline; filename="gem-event-${event.id}.ics"`
  );
  if (syncMeta.revision) {
    reply.header("X-Gem-Calendar-Revision", syncMeta.revision);
  }
  if (syncMeta.lastSyncedAt) {
    reply.header("X-Gem-Calendar-Last-Synced-At", syncMeta.lastSyncedAt);
  }
  return reply.send(ics);
});

app.get("/events/:id/calendar/google-link", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  await canAccessEvent(prisma, params.id, currentUser.id);

  const event = await prisma.event.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      title: true,
      details: true,
      dateTime: true,
      endsAt: true,
      location: true,
      updatedAt: true,
    },
  });

  if (!event) {
    return reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
  }

  const url = buildGoogleCalendarLink(
    {
      id: event.id,
      title: event.title,
      details: event.details,
      dateTime: event.dateTime,
      endsAt: event.endsAt,
      location: event.location,
      updatedAt: event.updatedAt,
    },
    process.env.WEB_BASE_URL
  );

  return reply.send({
    eventId: event.id,
    provider: "google",
    url,
  });
});

app.get("/groups/:groupId/calendar.ics", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(calendarGroupParamsSchema, request.params);
  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);

  const group = await prisma.group.findUnique({
    where: { id: params.groupId },
    select: { id: true, name: true },
  });

  if (!group) {
    return reply.status(404).send({ error: "Group not found", code: "NOT_FOUND" });
  }

  const events = await prisma.event.findMany({
    where: {
      groupId: params.groupId,
      dateTime: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      ...visibleEventWhere(currentUser.id, isAdminRole(membership.role)),
    },
    orderBy: { dateTime: "asc" },
  });

  const ics = buildIcsCalendar(
    events.map((event) => ({
      id: event.id,
      title: event.title,
      details: event.details,
      dateTime: event.dateTime,
      endsAt: event.endsAt,
      location: event.location,
      updatedAt: event.updatedAt,
    })),
    {
      calendarName: `GEM - ${group.name}`,
      webBaseUrl: process.env.WEB_BASE_URL,
    }
  );

  const syncMeta = await getCalendarSyncMeta(group.id);

  reply.header("Content-Type", "text/calendar; charset=utf-8");
  reply.header(
    "Content-Disposition",
    `inline; filename="gem-group-${group.id}.ics"`
  );
  if (syncMeta.revision) {
    reply.header("X-Gem-Calendar-Revision", syncMeta.revision);
  }
  if (syncMeta.lastSyncedAt) {
    reply.header("X-Gem-Calendar-Last-Synced-At", syncMeta.lastSyncedAt);
  }
  return reply.send(ics);
});

// ============================================================================
// Calendar Feed Subscription Routes
// ============================================================================

// POST /groups/:groupId/calendar-token — generate (or return existing) feed token
const calendarTokenParamsSchema = z.object({ groupId: z.string() });

app.post("/groups/:groupId/calendar-token", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(calendarTokenParamsSchema, request.params);
  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const token = randomBytes(32).toString("hex");
  const group = await prisma.group.update({
    where: { id: params.groupId },
    data: { calendarToken: token },
    select: { calendarToken: true },
  });

  const feedUrl = buildCalendarFeedUrl(group.calendarToken ?? token);
  return reply.send({ feedUrl });
});

// DELETE /groups/:groupId/calendar-token — revoke feed token
app.delete("/groups/:groupId/calendar-token", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(calendarTokenParamsSchema, request.params);
  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  await prisma.group.update({
    where: { id: params.groupId },
    data: { calendarToken: null },
  });

  return reply.status(204).send();
});

// GET /groups/:groupId/calendar-token — return existing token (if any)
app.get("/groups/:groupId/calendar-token", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(calendarTokenParamsSchema, request.params);
  await requireGroupMembership(prisma, currentUser.id, params.groupId);

  const group = await prisma.group.findUnique({
    where: { id: params.groupId },
    select: { calendarToken: true },
  });

  if (!group?.calendarToken) {
    return reply.send({ feedUrl: null });
  }

  const feedUrl = buildCalendarFeedUrl(group.calendarToken);
  return reply.send({ feedUrl });
});

// GET /calendar/group-feed/:token.ics — public feed endpoint (token = auth, no JWT)
const groupFeedParamsSchema = z.object({ token: z.string().min(64).max(64) });

app.get("/calendar/group-feed/:token.ics", async (request, reply) => {
  const params = await validateRequest(groupFeedParamsSchema, request.params);

  const group = await prisma.group.findUnique({
    where: { calendarToken: params.token },
    select: {
      id: true,
      name: true,
    },
  });

  const legacyMembership = !group
    ? await prisma.membership.findUnique({
        where: { calendarToken: params.token },
        select: {
          group: {
            select: {
              id: true,
              name: true,
            },
          },
          status: true,
        },
      })
    : null;

  const resolvedGroup = group ?? legacyMembership?.group ?? null;
  if (!resolvedGroup || (legacyMembership && legacyMembership.status !== "active")) {
    return reply.status(404).send("Not found");
  }

  const { ics, syncMeta, latestUpdatedAt } = await buildCalendarFeedResponse(
    resolvedGroup.id,
    resolvedGroup.name
  );

  reply.header("Content-Type", "text/calendar; charset=utf-8");
  reply.header("Cache-Control", "no-cache, max-age=0, must-revalidate");
  reply.header(
    "Content-Disposition",
    `inline; filename="gem-${resolvedGroup.id}.ics"`
  );
  if (syncMeta.revision) {
    reply.header("ETag", `W/\"${syncMeta.revision}\"`);
    reply.header("X-Gem-Calendar-Revision", syncMeta.revision);
  }
  if (syncMeta.lastSyncedAt) {
    reply.header("X-Gem-Calendar-Last-Synced-At", syncMeta.lastSyncedAt);
  }
  if (latestUpdatedAt) {
    reply.header("Last-Modified", formatHttpDate(latestUpdatedAt));
  }
  return reply.send(ics);
});

// ============================================================================
// Per-user calendar preference routes
// ============================================================================

const calendarPrefsBodySchema = z.object({
  filterMode: z.enum(["all", "rsvp", "tags"]),
  tagIds: z.array(schemas.id).optional(),
});

async function getOrCreateCalendarPref(userId: string, groupId: string) {
  const existing = await prisma.userCalendarPreference.findUnique({
    where: { userId_groupId: { userId, groupId } },
  });
  if (existing) return existing;
  const token = randomBytes(32).toString("hex");
  return prisma.userCalendarPreference.create({
    data: { userId, groupId, calendarToken: token },
  });
}

// GET /groups/:groupId/calendar/preferences — return (or auto-create) user's prefs + feed URL
app.get("/groups/:groupId/calendar/preferences", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);
  await requireGroupMembership(prisma, currentUser.id, params.groupId);

  const pref = await getOrCreateCalendarPref(currentUser.id, params.groupId);
  return reply.send({
    filterMode: pref.filterMode,
    tagIds: pref.tagIds ? pref.tagIds.split(",").filter(Boolean) : [],
    feedUrl: buildUserCalendarFeedUrl(pref.calendarToken),
  });
});

// PUT /groups/:groupId/calendar/preferences — upsert user's filter settings
app.put("/groups/:groupId/calendar/preferences", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);
  const body = await validateRequest(calendarPrefsBodySchema, request.body);
  await requireGroupMembership(prisma, currentUser.id, params.groupId);

  const tagIdsStr = body.filterMode === "tags" && Array.isArray(body.tagIds)
    ? body.tagIds.join(",")
    : "";

  const pref = await prisma.userCalendarPreference.upsert({
    where: { userId_groupId: { userId: currentUser.id, groupId: params.groupId } },
    update: { filterMode: body.filterMode, tagIds: tagIdsStr, updatedAt: new Date() },
    create: {
      userId: currentUser.id,
      groupId: params.groupId,
      filterMode: body.filterMode,
      tagIds: tagIdsStr,
      calendarToken: randomBytes(32).toString("hex"),
    },
  });

  return reply.send({
    filterMode: pref.filterMode,
    tagIds: pref.tagIds ? pref.tagIds.split(",").filter(Boolean) : [],
    feedUrl: buildUserCalendarFeedUrl(pref.calendarToken),
  });
});

// GET /calendar/user-feed/:token.ics — public per-user ICS feed (token = auth)
const userFeedParamsSchema = z.object({ token: z.string().min(64).max(64) });

app.get("/calendar/user-feed/:token.ics", async (request, reply) => {
  const params = await validateRequest(userFeedParamsSchema, request.params);

  const pref = await prisma.userCalendarPreference.findUnique({
    where: { calendarToken: params.token },
    select: { userId: true, groupId: true, filterMode: true, tagIds: true },
  });
  if (!pref) return reply.status(404).send("Not found");

  const membership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: pref.userId, groupId: pref.groupId } },
    select: { status: true },
  });
  if (!membership || membership.status !== "active") return reply.status(403).send("Forbidden");

  const group = await prisma.group.findUnique({
    where: { id: pref.groupId },
    select: { name: true },
  });
  if (!group) return reply.status(404).send("Not found");

  let whereClause: object = { groupId: pref.groupId, isPrivate: false };

  if (pref.filterMode === "rsvp") {
    const rsvps = await prisma.rSVP.findMany({
      where: { userId: pref.userId, status: { in: ["yes", "maybe"] }, event: { groupId: pref.groupId } },
      select: { eventId: true },
    });
    const rsvpEventIds = rsvps.map((r) => r.eventId);
    // Include private events the user RSVPed to (they were invited, so it's their own calendar)
    whereClause = { id: { in: rsvpEventIds }, groupId: pref.groupId };
  } else if (pref.filterMode === "tags") {
    const tagIdList = pref.tagIds.split(",").filter(Boolean);
    // When no tags are selected, show empty feed rather than falling through to all events.
    whereClause = tagIdList.length > 0
      ? { groupId: pref.groupId, isPrivate: false, tags: { some: { id: { in: tagIdList } } } }
      : { id: { in: [] } }; // no tags selected → empty calendar
  }

  const events = await prisma.event.findMany({
    where: whereClause,
    orderBy: { dateTime: "asc" },
    select: {
      id: true, title: true, details: true,
      dateTime: true, endsAt: true, location: true, updatedAt: true,
    },
  });

  const ics = buildIcsCalendar(events, {
    calendarName: `GEM - ${group.name}`,
    webBaseUrl: process.env.WEB_BASE_URL,
  });

  const syncMeta = await getCalendarSyncMeta(pref.groupId);
  const latestUpdatedAt = events.reduce<Date | null>((latest, ev) => {
    if (!latest || ev.updatedAt > latest) return ev.updatedAt;
    return latest;
  }, null);

  reply.header("Content-Type", "text/calendar; charset=utf-8");
  reply.header("Cache-Control", "no-cache, max-age=0, must-revalidate");
  reply.header("Content-Disposition", `inline; filename="gem-user-${pref.groupId}.ics"`);
  if (syncMeta.revision) reply.header("ETag", `W/\"${syncMeta.revision}\"`);
  if (latestUpdatedAt) reply.header("Last-Modified", formatHttpDate(latestUpdatedAt));
  return reply.send(ics);
});

app.post("/calendar/sync/webhook", async (request, reply) => {
  const providedSecret = request.headers["x-calendar-webhook-secret"];

  if (typeof providedSecret !== "string" || providedSecret !== calendarWebhookSecret) {
    return reply.status(403).send({
      error: "Invalid calendar webhook secret",
      code: "FORBIDDEN",
    });
  }

  const body = await validateRequest(calendarSyncWebhookBodySchema, request.body);
  await queueCalendarSync(body.groupId, body.reason, body.eventId);

  return reply.status(202).send({
    accepted: true,
    groupId: body.groupId,
    eventId: body.eventId ?? null,
    reason: body.reason,
  });
});
