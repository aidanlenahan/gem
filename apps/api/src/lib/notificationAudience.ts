/** Pure helpers for deciding who gets a notification, and on which device. */

export type PushTarget = { id: string; userId: string; endpoint: string; authSecret: string; p256dh: string };

/** One person can have several devices, so subscriptions are grouped, not mapped. */
export function groupSubscriptionsByUser<T extends { userId: string }>(subscriptions: T[]): Map<string, T[]> {
  const byUser = new Map<string, T[]>();
  for (const sub of subscriptions) {
    const list = byUser.get(sub.userId);
    if (list) list.push(sub);
    else byUser.set(sub.userId, [sub]);
  }
  return byUser;
}

export type Audience = {
  /** Active members of the group. */
  memberIds: string[];
  actorUserId?: string;
  /** Narrow to these people, when given. */
  recipientUserIds?: string[];
  /** Already told about this in another notification. */
  excludeUserIds?: string[];
  /** People who may see the private event or invite-only channel; null when it's open to all. */
  allowedUserIds?: string[] | null;
};

export function resolveRecipients(a: Audience): Set<string> {
  const excluded = new Set(a.excludeUserIds ?? []);
  if (a.actorUserId) excluded.add(a.actorUserId);
  const wanted = a.recipientUserIds?.length ? new Set(a.recipientUserIds) : null;
  const allowed = a.allowedUserIds ? new Set(a.allowedUserIds) : null;
  return new Set(
    a.memberIds.filter((id) => !excluded.has(id) && (!wanted || wanted.has(id)) && (!allowed || allowed.has(id)))
  );
}

/** What applies until someone chooses. Must match defaultsToOn in the web app's notification settings. */
export function defaultsToOn(type: string, channel: string): boolean {
  return !(channel === "email" && (type === "chat_message" || type === "event_start"));
}
