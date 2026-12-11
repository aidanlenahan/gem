import { describe, expect, it, vi } from "vitest";
import { assertTagsInGroup } from "../lib/tags.js";
import { AppError } from "../lib/errors.js";

// Tags owned by two groups. A request from group A must never be able to
// attach group B's tag (reproduced on staging 2026-12-11 before this fix).
const TAGS = [
  { id: "tag-a1", groupId: "group-a" },
  { id: "tag-a2", groupId: "group-a" },
  { id: "tag-b1", groupId: "group-b" },
];

function fakePrisma() {
  const findMany = vi.fn(async ({ where }: { where: { id: { in: string[] }; groupId: string } }) =>
    TAGS.filter((t) => where.id.in.includes(t.id) && t.groupId === where.groupId).map(({ id }) => ({ id }))
  );
  return { prisma: { tag: { findMany } }, findMany };
}

describe("assertTagsInGroup", () => {
  it("accepts tags that all belong to the group", async () => {
    const { prisma } = fakePrisma();
    await expect(assertTagsInGroup(prisma, "group-a", ["tag-a1", "tag-a2"])).resolves.toBeUndefined();
  });

  it("rejects a tag from another group with 400 INVALID_TAGS", async () => {
    const { prisma } = fakePrisma();
    const err = await assertTagsInGroup(prisma, "group-a", ["tag-a1", "tag-b1"]).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ statusCode: 400, code: "INVALID_TAGS" });
  });

  it("rejects unknown tag ids", async () => {
    const { prisma } = fakePrisma();
    await expect(assertTagsInGroup(prisma, "group-a", ["nope"])).rejects.toMatchObject({ code: "INVALID_TAGS" });
  });

  it("treats duplicate ids as one tag", async () => {
    const { prisma } = fakePrisma();
    await expect(assertTagsInGroup(prisma, "group-a", ["tag-a1", "tag-a1"])).resolves.toBeUndefined();
  });

  it("skips the database for empty or missing lists", async () => {
    const { prisma, findMany } = fakePrisma();
    await assertTagsInGroup(prisma, "group-a", []);
    await assertTagsInGroup(prisma, "group-a", undefined);
    expect(findMany).not.toHaveBeenCalled();
  });
});
