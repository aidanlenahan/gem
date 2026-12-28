import { cache, prisma } from "../clients.js";
import { isAdminRole } from "../middleware/authorization.js";
import { removeUserFromChannels } from "./chat.js";
import { chatIo } from "./live.js";

/** Takes a user's open connections out of invite-only channels they can no longer read. */
export async function dropLostChannelAccess(userId: string, groupId: string) {
  const membership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId, groupId } },
    select: { role: true },
  });
  if (membership && isAdminRole(membership.role)) return;
  const lost = await prisma.channel.findMany({
    where: { groupId, isInviteOnly: true, subscriptions: { none: { userId } } },
    select: { id: true },
  });
  removeUserFromChannels(chatIo, userId, lost.map((c) => c.id));
}

/** Clears what a former member could still use: channel invites, feeds and live chat. */
export async function cleanUpFormerMember(userId: string, groupId: string) {
  const channels = await prisma.channel.findMany({ where: { groupId }, select: { id: true } });
  await prisma.$transaction([
    prisma.channelSubscription.deleteMany({ where: { userId, channel: { groupId } } }),
    prisma.eventInvite.deleteMany({ where: { userId, event: { groupId } } }),
    prisma.userCalendarPreference.deleteMany({ where: { userId, groupId } }),
  ]);
  removeUserFromChannels(chatIo, userId, channels.map((c) => c.id));
  await cache.del(`cache:groups:${userId}`, `cache:group:${groupId}`);
}
