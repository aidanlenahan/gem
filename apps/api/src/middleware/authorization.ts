import type { PrismaClient } from "../generated/prisma/index.js";
import { AppError } from "../lib/errors.js";

const ADMIN_ROLES = ["owner", "admin"] as const;

export async function requireGroupMembership(
  prisma: PrismaClient,
  userId: string,
  groupId: string
) {
  const membership = await prisma.membership.findUnique({
    where: {
      userId_groupId: {
        userId,
        groupId,
      },
    },
  });

  if (!membership) {
    throw new AppError(403, "Group membership required", "FORBIDDEN");
  }

  if (membership.status !== "active") {
    throw new AppError(403, "Your join request for this group has not been approved by the admins yet. Please try again later.", "MEMBERSHIP_PENDING");
  }

  return membership;
}

export function requireRole(
  role: string,
  allowed: readonly string[] = ADMIN_ROLES
) {
  if (!allowed.includes(role)) {
    throw new AppError(403, "Insufficient permissions", "FORBIDDEN");
  }
}

export async function canAccessEvent(
  prisma: PrismaClient,
  eventId: string,
  userId: string
) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: {
      invites: true,
    },
  });

  if (!event) {
    throw new AppError(404, "Event not found", "NOT_FOUND");
  }

  const membership = await requireGroupMembership(prisma, userId, event.groupId);

  const isAdmin = ADMIN_ROLES.includes(membership.role as (typeof ADMIN_ROLES)[number]);
  const isCreator = event.createdById === userId;
  const hasInvite = event.invites.some((invite) => invite.userId === userId);

  if (event.isPrivate && !isAdmin && !isCreator && !hasInvite) {
    throw new AppError(
      403,
      "This event is invite-only",
      "INVITE_ONLY_FORBIDDEN"
    );
  }

  return {
    event,
    membership,
    isAdmin,
    isCreator,
    hasInvite,
  };
}

/** Events a plain member may see: public ones, their own, and ones they're invited to. */
export function visibleEventWhere(userId: string, isAdmin: boolean) {
  if (isAdmin) return {};
  return {
    OR: [
      { isPrivate: false },
      { createdById: userId },
      { invites: { some: { userId } } },
    ],
  };
}

export const isAdminRole = (role: string) => (ADMIN_ROLES as readonly string[]).includes(role);

/**
 * Loads a channel in the group and checks the user may read it. Invite-only
 * channels need a subscription, or an owner/admin role.
 */
export async function requireChannelAccess(
  prisma: PrismaClient,
  userId: string,
  groupId: string,
  channelId: string
) {
  const membership = await requireGroupMembership(prisma, userId, groupId);
  const channel = await prisma.channel.findFirst({
    where: { id: channelId, groupId },
  });
  if (!channel) throw new AppError(404, "Channel not found", "NOT_FOUND");

  const isAdmin = isAdminRole(membership.role);
  if (channel.isInviteOnly && !isAdmin) {
    const subscription = await prisma.channelSubscription.findUnique({
      where: { userId_channelId: { userId, channelId } },
      select: { id: true },
    });
    if (!subscription) {
      throw new AppError(403, "This channel is invite-only", "CHANNEL_INVITE_ONLY");
    }
  }
  return { membership, channel, isAdmin };
}
