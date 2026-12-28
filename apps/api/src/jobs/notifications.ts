import type { FastifyBaseLogger } from "fastify";
import type { Server as SocketIOServer } from "socket.io";
import type { PrismaClient } from "../generated/prisma/index.js";
import { getUserIdsViewingChannel } from "../lib/chat.js";
import { isMailConfigured, sendTransactionalEmail } from "../lib/mailer.js";
import { defaultsToOn, groupSubscriptionsByUser, resolveRecipients, type PushTarget } from "../lib/notificationAudience.js";
import { buildNotificationEmail, isWebPushConfigured, sendPushNotification } from "../lib/notifications.js";

export type NotificationFanoutJobData = {
  type: "chat_message" | "event_created" | "event_changed" | "invite" | "rsvp_update" | "event_start" | "mention";
  groupId: string;
  actorUserId?: string;
  eventId?: string;
  channelId?: string;
  tagIds?: string[];
  recipientUserIds?: string[];
  excludeUserIds?: string[];
  title: string;
  body: string;
  url?: string; // deep-link path shown in the in-app notification inbox
  reminderOffsetMinutes?: number; // event_start only: which reminder window fired
};

type Deps = {
  prisma: PrismaClient;
  log: () => FastifyBaseLogger;
  io: () => SocketIOServer | undefined;
};

const DEFAULT_REMINDER_MINUTES = 15;

/** Sends to every device; drops the ones the push service says are gone. */
export async function pushToDevices(
  prisma: PrismaClient,
  devices: PushTarget[],
  payload: Record<string, unknown>
): Promise<{ sent: number; errors: Array<{ statusCode?: number; body?: string; message?: string }> }> {
  let sent = 0;
  const errors: Array<{ statusCode?: number; body?: string; message?: string }> = [];
  await Promise.all(
    devices.map(async (device) => {
      try {
        await sendPushNotification(device, payload);
        sent += 1;
      } catch (error) {
        const pushError = error as { statusCode?: number; body?: string; message?: string };
        errors.push(pushError);
        if (pushError.statusCode === 404 || pushError.statusCode === 410) {
          await prisma.notificationSubscription.deleteMany({ where: { id: device.id } });
        }
      }
    })
  );
  return { sent, errors };
}

export function createNotificationFanout({ prisma, log, io }: Deps) {
  /** Who may see what this is about, or null when every member can. */
  async function allowedUserIds(data: NotificationFanoutJobData): Promise<string[] | null> {
    if (data.channelId) {
      const channel = await prisma.channel.findUnique({
        where: { id: data.channelId },
        select: { isInviteOnly: true, subscriptions: { select: { userId: true } } },
      });
      if (!channel) return [];
      if (channel.isInviteOnly) return channel.subscriptions.map((s) => s.userId);
    }
    if (data.eventId) {
      const event = await prisma.event.findUnique({
        where: { id: data.eventId },
        select: { isPrivate: true, createdById: true, invites: { select: { userId: true } } },
      });
      if (!event) return [];
      if (event.isPrivate) return [event.createdById, ...event.invites.map((i) => i.userId)].filter((id) => id !== null);
    }
    return null;
  }

  async function dropTagOptOuts(recipients: Set<string>, data: NotificationFanoutJobData) {
    const tagIds = data.tagIds ?? [];
    const userIds = [...recipients];
    if (tagIds.length === 0) {
      if (data.type !== "event_created" && data.type !== "event_changed") return;
      const optedOut = await prisma.membership.findMany({
        where: { userId: { in: userIds }, groupId: data.groupId, notifyUntaggedEvents: false },
        select: { userId: true },
      });
      for (const { userId } of optedOut) recipients.delete(userId);
      return;
    }
    // People are subscribed by default, so only an opt-out of every tag counts
    const optedOut = await prisma.userTagPreference.findMany({
      where: { userId: { in: userIds }, tagId: { in: tagIds }, subscribed: false },
      select: { userId: true, tagId: true },
    });
    for (const userId of new Set(optedOut.map((o) => o.userId))) {
      const muted = new Set(optedOut.filter((o) => o.userId === userId).map((o) => o.tagId));
      if (tagIds.every((id) => muted.has(id))) recipients.delete(userId);
    }
  }

  async function findRecipients(data: NotificationFanoutJobData): Promise<Set<string>> {
    const members = await prisma.membership.findMany({
      where: { groupId: data.groupId, status: "active" },
      select: { userId: true },
    });
    const memberIds = members.map((m) => m.userId);

    if (data.type === "event_start") {
      const going = await prisma.rSVP.findMany({
        where: { eventId: data.eventId, status: "yes" },
        select: { userId: true },
      });
      if (going.length === 0) return new Set();
      return resolveRecipients({ memberIds, recipientUserIds: going.map((r) => r.userId) });
    }

    const recipients = resolveRecipients({
      memberIds,
      actorUserId: data.actorUserId,
      recipientUserIds: data.recipientUserIds,
      excludeUserIds: data.excludeUserIds,
      allowedUserIds: await allowedUserIds(data),
    });
    if (recipients.size === 0) return recipients;
    await dropTagOptOuts(recipients, data);

    if (data.actorUserId) {
      const mutes = await prisma.userMute.findMany({
        where: { mutedId: data.actorUserId, muterId: { in: [...recipients] } },
        select: { muterId: true },
      });
      for (const { muterId } of mutes) recipients.delete(muterId);
    }
    return recipients;
  }

  return async function fanOut(data: NotificationFanoutJobData): Promise<void> {
    if (data.type !== "event_start" && data.type !== "mention" && data.eventId) {
      const event = await prisma.event.findUnique({ where: { id: data.eventId }, select: { dateTime: true } });
      if (event && event.dateTime < new Date()) return;
    }

    const recipientIds = [...(await findRecipients(data))];
    if (recipientIds.length === 0) return;

    const [users, prefs, subscriptions, viewing] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: recipientIds } }, select: { id: true, email: true } }),
      prisma.userNotificationPreference.findMany({ where: { userId: { in: recipientIds }, type: data.type } }),
      prisma.notificationSubscription.findMany({ where: { userId: { in: recipientIds } } }),
      data.type === "chat_message" && data.channelId ? getUserIdsViewingChannel(io(), data.channelId) : new Set<string>(),
    ]);
    const prefByKey = new Map(prefs.map((p) => [`${p.userId}:${p.channel}`, p]));
    const devicesByUser = groupSubscriptionsByUser(subscriptions);

    // Reminders also have to match the time the person chose
    const isOn = (userId: string, channel: string) => {
      const pref = prefByKey.get(`${userId}:${channel}`);
      if (!(pref ? pref.enabled : defaultsToOn(data.type, channel))) return false;
      if (data.type !== "event_start") return true;
      return (pref?.reminderOffsetMinutes ?? DEFAULT_REMINDER_MINUTES) === (data.reminderOffsetMinutes ?? DEFAULT_REMINDER_MINUTES);
    };

    const payload = {
      title: data.title,
      body: data.body,
      url: data.url,
      eventId: data.eventId,
      type: data.type,
      tag: data.channelId ? `channel:${data.channelId}` : data.eventId ? `event:${data.eventId}` : undefined,
    };

    for (const user of users) {
      const readingNow = viewing.has(user.id);
      // The inbox filters by preference when it's read, so chat and event news is always stored
      if (data.type !== "event_start" || isOn(user.id, "in_app")) {
        try {
          await prisma.notificationEvent.create({
            data: {
              type: data.type,
              recipientId: user.id,
              eventId: data.eventId,
              title: data.title,
              body: data.body,
              url: data.url ?? null,
              sentAt: new Date(),
              readAt: readingNow ? new Date() : null,
            },
          });
        } catch (error) {
          const message = (error as Error).message || "";
          // The event or person can be deleted while this waits in the queue. Skip them rather
          // than failing the job, since a retry would notify everyone before them twice.
          if (/NotificationEvent_(eventId|recipientId)_fkey/.test(message)) {
            log().warn({ eventId: data.eventId, recipientId: user.id }, "Skipping notification for deleted event or recipient");
            continue;
          }
          throw error;
        }
      }

      if (readingNow) continue;

      const devices = devicesByUser.get(user.id) ?? [];
      if (devices.length > 0 && isWebPushConfigured() && isOn(user.id, "push")) {
        const unread = await prisma.notificationEvent.count({ where: { recipientId: user.id, readAt: null } });
        await pushToDevices(prisma, devices, { ...payload, unread });
      }

      if (isMailConfigured() && isOn(user.id, "email")) {
        const webBase = (process.env.WEB_BASE_URL || "").replace(/\/$/, "");
        const ctaUrl = data.eventId ? `${webBase}/events/${data.eventId}` : `${webBase}${data.url ?? ""}` || undefined;
        const email = buildNotificationEmail({ title: data.title, body: data.body, ctaUrl });
        try {
          await sendTransactionalEmail({ to: user.email, subject: data.title, html: email.html, text: email.text });
        } catch (error) {
          log().error({ err: error, recipientId: user.id }, "Notification email failed");
        }
      }
    }
  };
}
