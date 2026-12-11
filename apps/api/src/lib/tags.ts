import { AppError } from "./errors.js";

type TagLookup = {
  tag: {
    findMany(args: { where: { id: { in: string[] }; groupId: string }; select: { id: true } }): Promise<Array<{ id: string }>>;
  };
};

/**
 * Throws 400 INVALID_TAGS unless every tag id belongs to the group.
 * Call before connecting tags to anything group-scoped (events, templates,
 * channels); Prisma's `connect` alone accepts any existing tag id.
 */
export async function assertTagsInGroup(prisma: TagLookup, groupId: string, tagIds: string[] | undefined): Promise<void> {
  if (!tagIds?.length) return;
  const unique = [...new Set(tagIds)];
  const found = await prisma.tag.findMany({ where: { id: { in: unique }, groupId }, select: { id: true } });
  if (found.length !== unique.length) {
    throw new AppError(400, "One or more tags not found in this group", "INVALID_TAGS");
  }
}
