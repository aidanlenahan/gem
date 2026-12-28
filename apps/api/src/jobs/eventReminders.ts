import { sanitizeNotifText } from "../lib/text.js";
import { notificationQueue } from "./notificationQueue.js";

const REMINDER_OFFSETS_MINUTES = [15, 60, 1440] as const;

const reminderBody = (offsetMinutes: number, title: string) => {
  if (offsetMinutes === 1440) return `"${title}" is starting tomorrow`;
  if (offsetMinutes === 60) return `"${title}" starts in 1 hour`;
  return `"${title}" starts in 15 minutes`;
};

export async function scheduleEventStartNotification(event: { id: string; groupId: string; title: string; dateTime: Date }) {
  for (const offset of REMINDER_OFFSETS_MINUTES) {
    const jobId = `event-start-${event.id}-${offset}m`;
    const delay = event.dateTime.getTime() - Date.now() - offset * 60 * 1000;

    const existing = await notificationQueue.getJob(jobId);
    if (existing) await existing.remove();

    if (delay <= 0) continue;

    await notificationQueue.add(
      "fanout",
      {
        type: "event_start",
        groupId: event.groupId,
        eventId: event.id,
        title: sanitizeNotifText(event.title),
        body: sanitizeNotifText(reminderBody(offset, event.title)),
        url: `/events/${event.id}`,
        reminderOffsetMinutes: offset,
      },
      { jobId, delay }
    );
  }
}

export async function cancelEventStartNotification(eventId: string) {
  for (const offset of REMINDER_OFFSETS_MINUTES) {
    const existing = await notificationQueue.getJob(`event-start-${eventId}-${offset}m`);
    if (existing) await existing.remove();
  }
  // cancel legacy single-job format
  const legacy = await notificationQueue.getJob(`event-start-${eventId}`);
  if (legacy) await legacy.remove();
}
