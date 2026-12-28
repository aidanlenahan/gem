import { prisma } from "../clients.js";

export async function parseMentionedUsers(
  content: string,
  groupId: string,
  excludeUserId: string
): Promise<{ id: string; username: string }[]> {
  const handles = [...new Set(
    [...content.matchAll(/@([a-zA-Z0-9_.-]+)/g)].map((m) => m[1])
  )];
  if (handles.length === 0) return [];

  const users = await prisma.user.findMany({
    where: {
      username: { in: handles, mode: "insensitive" },
      memberships: { some: { groupId, status: "active" } },
      NOT: { id: excludeUserId },
    },
    select: { id: true, username: true },
  });
  return users.filter((u): u is { id: string; username: string } => u.username !== null);
}

export async function parseTagMentions(
  content: string,
  groupId: string,
  excludeUserId: string
): Promise<{ tagId: string; tagName: string; recipientIds: string[] }[]> {
  const names = [...new Set(
    [...content.matchAll(/#([a-zA-Z0-9_-]+)/g)].map((m) => m[1])
  )];
  if (names.length === 0) return [];

  const tags = await prisma.tag.findMany({
    where: { groupId, name: { in: names, mode: "insensitive" } },
    select: { id: true, name: true },
  });
  if (tags.length === 0) return [];

  const results: { tagId: string; tagName: string; recipientIds: string[] }[] = [];
  for (const tag of tags) {
    // Active members who haven't opted out of this tag
    const memberships = await prisma.membership.findMany({
      where: {
        groupId,
        status: "active",
        userId: { not: excludeUserId },
        user: {
          userTagPrefs: {
            none: { tagId: tag.id, subscribed: false },
          },
        },
      },
      select: { userId: true },
    });
    if (memberships.length > 0) {
      results.push({ tagId: tag.id, tagName: tag.name, recipientIds: memberships.map((m) => m.userId) });
    }
  }
  return results;
}
