import { z } from "zod";
import { app } from "../app.js";
import { cache, prisma } from "../clients.js";
import { groupIdParamsSchema } from "../lib/params.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { requireGroupMembership, requireRole } from "../middleware/authorization.js";

const createTagBodySchema = z.object({
  name: z.string().min(1).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
}).strict();

const updateTagBodySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
}).strict();

const tagParamsSchema = z.object({
  groupId: schemas.id,
  tagId: schemas.id,
});

// ============================================================================
// Tags CRUD Routes
// ============================================================================

app.get("/groups/:groupId/tags", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  await requireGroupMembership(prisma, currentUser.id, params.groupId);

  const tagsCacheKey = `cache:tags:${params.groupId}`;
  const cachedTags = await cache.get(tagsCacheKey);
  if (cachedTags) return reply.send(cachedTags); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write

  const tags = await prisma.tag.findMany({
    where: { groupId: params.groupId },
    orderBy: { name: "asc" },
  });

  const tagsResult = { tags };
  await cache.set(tagsCacheKey, tagsResult, 60);
  return reply.send(tagsResult); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
});

app.post("/groups/:groupId/tags", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);
  const body = await validateRequest(createTagBodySchema, request.body);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const tag = await prisma.tag.create({
    data: {
      groupId: params.groupId,
      name: body.name,
      color: body.color,
    },
  });

  await prisma.auditLog.create({
    data: {
      groupId: params.groupId,
      actorId: currentUser.id,
      action: "tag_created",
      meta: { tagName: body.name },
    },
  });

  await cache.del(`cache:tags:${params.groupId}`);
  return reply.status(201).send({ tag });
});

app.patch("/groups/:groupId/tags/:tagId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(tagParamsSchema, request.params);
  const body = await validateRequest(updateTagBodySchema, request.body);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const tag = await prisma.tag.findFirst({
    where: { id: params.tagId, groupId: params.groupId },
  });

  if (!tag) {
    return reply.status(404).send({ error: "Tag not found", code: "NOT_FOUND" });
  }

  const updated = await prisma.tag.update({
    where: { id: params.tagId },
    data: {
      name: body.name,
      color: body.color,
    },
  });

  await cache.del(`cache:tags:${params.groupId}`);
  return reply.send({ tag: updated });
});

app.delete("/groups/:groupId/tags/:tagId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(tagParamsSchema, request.params);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const tag = await prisma.tag.findFirst({
    where: { id: params.tagId, groupId: params.groupId },
  });

  if (!tag) {
    return reply.status(404).send({ error: "Tag not found", code: "NOT_FOUND" });
  }

  await prisma.auditLog.create({
    data: {
      groupId: params.groupId,
      actorId: currentUser.id,
      action: "tag_deleted",
      meta: { tagName: tag.name },
    },
  });

  await prisma.tag.delete({ where: { id: params.tagId } });
  await cache.del(`cache:tags:${params.groupId}`);
  return reply.status(204).send();
});
