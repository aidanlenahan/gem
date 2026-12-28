import { z } from "zod";
import { app } from "../app.js";
import { prisma } from "../clients.js";
import { pushConfigured } from "../config.js";
import { pushToDevices } from "../jobs/notifications.js";
import { isMailConfigured, sendTransactionalEmail } from "../lib/mailer.js";
import { buildNotificationEmail } from "../lib/notifications.js";
import { untaggedPreferenceBodySchema } from "../lib/requestSchemas.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { requireGroupMembership } from "../middleware/authorization.js";

const notificationSubscribeBodySchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    auth: z.string().min(1),
    p256dh: z.string().min(1),
  }),
});

const notificationPushTestBodySchema = z.object({
  title: z.string().min(1).max(120).optional(),
  body: z.string().min(1).max(1000).optional(),
});

const notificationEmailTestBodySchema = z.object({
  subject: z.string().min(1).max(140).optional(),
  message: z.string().min(1).max(2000).optional(),
});

const notificationPrefParamsSchema = z.object({
  tagId: schemas.id,
});

const notificationPrefBodySchema = z.object({
  subscribed: z.boolean(),
});

const notificationPrefQuerySchema = z.object({
  groupId: schemas.id,
});

const notificationPreferencesBodySchema = z.array(
  z.object({
    type: z.enum(["chat_message", "event_created", "event_changed", "invite", "rsvp_update", "event_start", "mention"]),
    channel: z.enum(["push", "email", "in_app"]),
    enabled: z.boolean(),
    reminderOffsetMinutes: z.number().int().positive().nullable().optional(),
  })
);

// ============================================================================
// Notification Routes (Phase 5)
// ============================================================================

app.get("/notifications/config", async (request, reply) => {
  reply.header("Cache-Control", "private, max-age=3600, stale-while-revalidate=300");
  return reply.send({
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
    pushConfigured,
    emailConfigured: isMailConfigured(),
  });
});

const PUSH_ENDPOINT_ALLOWLIST = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "wns2.notify.windows.com",
  "web.push.apple.com",
];

function isPushEndpointAllowed(endpoint: string): boolean {
  try {
    const { protocol, hostname } = new URL(endpoint);
    if (protocol !== "https:") return false;
    return PUSH_ENDPOINT_ALLOWLIST.some((allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

app.post("/notifications/subscribe", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(notificationSubscribeBodySchema, request.body);

  if (!isPushEndpointAllowed(body.endpoint)) {
    return reply.status(400).send({ error: "Invalid push endpoint", code: "INVALID_ENDPOINT" });
  }

  const subscription = await prisma.notificationSubscription.upsert({
    where: { endpoint: body.endpoint },
    update: {
      userId: currentUser.id, // the device may have switched accounts
      authSecret: body.keys.auth,
      p256dh: body.keys.p256dh,
    },
    create: {
      userId: currentUser.id,
      endpoint: body.endpoint,
      authSecret: body.keys.auth,
      p256dh: body.keys.p256dh,
    },
  });

  return reply.status(201).send({ subscription });
});

app.delete("/notifications/subscribe", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(
    z.object({ endpoint: z.string().max(2000).optional() }).nullish(),
    request.body
  );

  // With an endpoint, only that device; without one, every device
  await prisma.notificationSubscription.deleteMany({
    where: { userId: currentUser.id, ...(body?.endpoint ? { endpoint: body.endpoint } : {}) },
  });

  return reply.send({ unsubscribed: true });
});

app.post("/notifications/test/push", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(notificationPushTestBodySchema, request.body);

  if (!pushConfigured) {
    return reply.status(503).send({
      error: "Push is not configured: missing VAPID keys",
      code: "PUSH_NOT_CONFIGURED",
    });
  }

  const devices = await prisma.notificationSubscription.findMany({
    where: { userId: currentUser.id },
  });
  if (devices.length === 0) {
    return reply.status(404).send({
      error: "No push subscription found for user",
      code: "NOT_FOUND",
    });
  }

  const { sent, errors } = await pushToDevices(prisma, devices, {
    title: body.title ?? "GEM test push",
    body: body.body ?? "Push notifications are configured correctly.",
    type: "test",
  });
  for (const pushError of errors) {
    app.log.error({
      msg: "Push notification send failed",
      statusCode: pushError.statusCode,
      body: pushError.body,
      errorMessage: pushError.message,
    });
  }
  if (sent === 0) {
    return reply.status(502).send({
      error: "Failed to send push notification",
      code: "PUSH_SEND_FAILED",
      detail: errors[0]?.body ?? errors[0]?.message,
    });
  }

  return reply.send({ delivered: true });
});

app.post("/notifications/test/email", { config: { rateLimit: { max: 3, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(notificationEmailTestBodySchema, request.body);

  if (!isMailConfigured()) {
    return reply.status(503).send({
      error: "Email not configured. Set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_EMAIL_API_TOKEN (or SMTP_USER + SMTP_PASS).",
      code: "EMAIL_NOT_CONFIGURED",
    });
  }

  const subject = body.subject ?? "GEM test email";
  const message =
    body.message ?? "Your email notification channel is configured correctly.";
  const template = buildNotificationEmail({
    title: subject,
    body: message,
    ctaUrl: process.env.WEB_BASE_URL,
  });

  await sendTransactionalEmail({
    to: currentUser.email,
    subject,
    html: template.html,
    text: template.text,
  });

  return reply.send({ sent: true });
});

app.get("/notifications/preferences/tags", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const query = await validateRequest(notificationPrefQuerySchema, request.query);

  await requireGroupMembership(prisma, currentUser.id, query.groupId);

  const [tags, prefs] = await Promise.all([
    prisma.tag.findMany({
      where: { groupId: query.groupId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.userTagPreference.findMany({
      where: {
        userId: currentUser.id,
        tag: { groupId: query.groupId },
      },
      select: { tagId: true, subscribed: true },
    }),
  ]);

  const prefMap = new Map(prefs.map((pref) => [pref.tagId, pref.subscribed]));

  return reply.send({
    groupId: query.groupId,
    preferences: tags.map((tag) => ({
      tagId: tag.id,
      tagName: tag.name,
      subscribed: prefMap.get(tag.id) ?? true,
    })),
  });
});

app.put("/notifications/preferences/tags/:tagId", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(notificationPrefParamsSchema, request.params);
  const body = await validateRequest(notificationPrefBodySchema, request.body);

  const tag = await prisma.tag.findUnique({
    where: { id: params.tagId },
    select: { id: true, groupId: true, name: true },
  });

  if (!tag) {
    return reply.status(404).send({ error: "Tag not found", code: "NOT_FOUND" });
  }

  await requireGroupMembership(prisma, currentUser.id, tag.groupId);

  const preference = await prisma.userTagPreference.upsert({
    where: {
      userId_tagId: {
        userId: currentUser.id,
        tagId: tag.id,
      },
    },
    update: {
      subscribed: body.subscribed,
    },
    create: {
      userId: currentUser.id,
      tagId: tag.id,
      subscribed: body.subscribed,
    },
  });

  return reply.send({
    preference: {
      tagId: tag.id,
      tagName: tag.name,
      subscribed: preference.subscribed,
    },
  });
});

app.get("/notifications/preferences/groups/:groupId/untagged", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = request.params as { groupId: string };

  const membership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: currentUser.id, groupId: params.groupId } },
    select: { notifyUntaggedEvents: true },
  });

  if (!membership) {
    return reply.status(404).send({ error: "Membership not found", code: "NOT_FOUND" });
  }

  return reply.send({ notifyUntaggedEvents: membership.notifyUntaggedEvents });
});

app.put("/notifications/preferences/groups/:groupId/untagged", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = request.params as { groupId: string };
  const body = await validateRequest(untaggedPreferenceBodySchema, request.body);

  const membership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: currentUser.id, groupId: params.groupId } },
  });

  if (!membership) {
    return reply.status(404).send({ error: "Membership not found", code: "NOT_FOUND" });
  }

  await prisma.membership.update({
    where: { userId_groupId: { userId: currentUser.id, groupId: params.groupId } },
    data: { notifyUntaggedEvents: body.notifyUntaggedEvents },
  });

  return reply.send({ notifyUntaggedEvents: body.notifyUntaggedEvents });
});

// ============================================================================
// Notification Preferences by Type Routes
// ============================================================================

app.get("/notifications/preferences", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);

  const preferences = await prisma.userNotificationPreference.findMany({
    where: { userId: currentUser.id },
    orderBy: [{ type: "asc" }, { channel: "asc" }],
  });

  return reply.send({ preferences });
});

app.put("/notifications/preferences", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(notificationPreferencesBodySchema, request.body);

  const results = [];
  for (const pref of body) {
    const reminderOffsetMinutes = pref.type === "event_start" ? (pref.reminderOffsetMinutes ?? null) : undefined;
    const result = await prisma.userNotificationPreference.upsert({
      where: {
        userId_type_channel: {
          userId: currentUser.id,
          type: pref.type,
          channel: pref.channel,
        },
      },
      update: { enabled: pref.enabled, ...(pref.type === "event_start" ? { reminderOffsetMinutes } : {}) },
      create: {
        userId: currentUser.id,
        type: pref.type,
        channel: pref.channel,
        enabled: pref.enabled,
        ...(pref.type === "event_start" ? { reminderOffsetMinutes } : {}),
      },
    });
    results.push(result);
  }

  return reply.send({ preferences: results });
});

// ============================================================================
// Notification Inbox Routes
// ============================================================================

export const NOTIFICATION_INBOX_TTL_DAYS = 7;

// Helper: resolve which notification types are in_app-enabled for a user (default true)
async function getEnabledInAppTypes(userId: string): Promise<string[]> {
  const allTypes = ["chat_message", "event_created", "event_changed", "invite", "rsvp_update", "event_start", "mention"];
  const prefs = await prisma.userNotificationPreference.findMany({
    where: { userId, channel: "in_app" },
    select: { type: true, enabled: true },
  });
  const prefMap = new Map(prefs.map((p) => [p.type, p.enabled]));
  return allTypes.filter((t) => prefMap.get(t) !== false);
}

// GET /notifications/inbox — all notifications for the current user (last 7 days), with readAt
app.get("/notifications/inbox", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const cutoff = new Date(Date.now() - NOTIFICATION_INBOX_TTL_DAYS * 24 * 60 * 60 * 1000);
  const enabledTypes = await getEnabledInAppTypes(currentUser.id);

  const notifications = await prisma.notificationEvent.findMany({
    where: {
      recipientId: currentUser.id,
      createdAt: { gte: cutoff },
      type: { in: enabledTypes },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, type: true, title: true, body: true, url: true, createdAt: true, readAt: true },
  });

  return reply.send({ notifications });
});

// GET /notifications/inbox/count — count of UNREAD notifications (last 7 days)
app.get("/notifications/inbox/count", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const cutoff = new Date(Date.now() - NOTIFICATION_INBOX_TTL_DAYS * 24 * 60 * 60 * 1000);
  const enabledTypes = await getEnabledInAppTypes(currentUser.id);

  const count = await prisma.notificationEvent.count({
    where: {
      recipientId: currentUser.id,
      createdAt: { gte: cutoff },
      type: { in: enabledTypes },
      readAt: null,
    },
  });

  return reply.send({ count });
});

// PATCH /notifications/inbox/:id/read — mark a single notification as read
app.patch("/notifications/inbox/:notificationId/read", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(z.object({ notificationId: schemas.id }), request.params);

  const updated = await prisma.notificationEvent.updateMany({
    where: { id: params.notificationId, recipientId: currentUser.id, readAt: null },
    data: { readAt: new Date() },
  });

  if (updated.count === 0) {
    // Either not found or already read — both are fine, return 204
  }

  return reply.status(204).send();
});

// PATCH /notifications/inbox/read-all — mark all unread notifications as read
app.patch("/notifications/inbox/read-all", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const cutoff = new Date(Date.now() - NOTIFICATION_INBOX_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.notificationEvent.updateMany({
    where: { recipientId: currentUser.id, createdAt: { gte: cutoff }, readAt: null },
    data: { readAt: new Date() },
  });

  return reply.status(204).send();
});

// DELETE /notifications/inbox/:id — permanently delete a single notification
app.delete("/notifications/inbox/:notificationId", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(
    z.object({ notificationId: schemas.id }),
    request.params,
  );

  const deleted = await prisma.notificationEvent.deleteMany({
    where: { id: params.notificationId, recipientId: currentUser.id },
  });

  if (deleted.count === 0) {
    return reply.status(404).send({ error: "Notification not found", code: "NOT_FOUND" });
  }

  return reply.status(204).send();
});

// DELETE /notifications/inbox — permanently delete all notifications for the current user
app.delete("/notifications/inbox", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const cutoff = new Date(Date.now() - NOTIFICATION_INBOX_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.notificationEvent.deleteMany({
    where: { recipientId: currentUser.id, createdAt: { gte: cutoff } },
  });

  return reply.status(204).send();
});
