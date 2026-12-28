import { app } from "../app.js";
import { prisma } from "../clients.js";
import { templateCreateBodySchema, templateUpdateBodySchema } from "../lib/requestSchemas.js";
import { assertTagsInGroup } from "../lib/tags.js";
import { validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { requireGroupMembership } from "../middleware/authorization.js";

// ─── Event Templates ──────────────────────────────────────────────────────────

const MAX_TEMPLATES_PER_GROUP = 15;

const templateInclude = {
  createdBy: { select: { id: true, name: true, avatarUrl: true } },
  tags: { select: { id: true, name: true, color: true } },
} as const;

// GET /groups/:groupId/event-templates — any member
app.get("/groups/:groupId/event-templates", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };
  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  const isAdmin = ["owner", "admin"].includes(membership.role);

  const templates = await prisma.eventTemplate.findMany({
    where: { groupId },
    orderBy: { createdAt: "desc" },
    include: templateInclude,
  });

  return reply.send({
    templates: templates.map((t) => ({
      ...t,
      isCreator: t.createdById === currentUser.id,
      isAdmin,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    })),
  });
});

// POST /groups/:groupId/event-templates — any member (max 15)
app.post("/groups/:groupId/event-templates", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };
  await requireGroupMembership(prisma, currentUser.id, groupId);

  const body = await validateRequest(templateCreateBodySchema, request.body);

  await assertTagsInGroup(prisma, groupId, body.tagIds);
  const existing = await prisma.eventTemplate.count({ where: { groupId } });
  if (existing >= MAX_TEMPLATES_PER_GROUP) {
    return reply.status(409).send({ error: `Groups can have at most ${MAX_TEMPLATES_PER_GROUP} templates. Delete one to add another.`, code: "TEMPLATE_LIMIT" });
  }

  const template = await prisma.eventTemplate.create({
    data: {
      groupId,
      createdById: currentUser.id,
      name: body.name,
      title: body.title,
      details: body.details ?? null,
      durationMinutes: body.durationMinutes ?? null,
      location: body.location ?? null,
      maxAttendees: body.maxAttendees ?? null,
      isPrivate: body.isPrivate ?? false,
      tags: body.tagIds?.length ? { connect: body.tagIds.map((id) => ({ id })) } : undefined,
    },
    include: templateInclude,
  });

  return reply.status(201).send({
    template: {
      ...template,
      isCreator: true,
      isAdmin: false,
      createdAt: template.createdAt.toISOString(),
      updatedAt: template.updatedAt.toISOString(),
    },
  });
});

// PATCH /event-templates/:templateId — creator or admin
app.patch("/event-templates/:templateId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { templateId } = request.params as { templateId: string };

  const existing = await prisma.eventTemplate.findUnique({ where: { id: templateId }, select: { groupId: true, createdById: true } });
  if (!existing) return reply.status(404).send({ error: "Template not found", code: "NOT_FOUND" });

  const membership = await requireGroupMembership(prisma, currentUser.id, existing.groupId);
  const isAdmin = ["owner", "admin"].includes(membership.role);
  if (existing.createdById !== currentUser.id && !isAdmin) {
    return reply.status(403).send({ error: "Only the creator or an admin can edit this template", code: "FORBIDDEN" });
  }

  const body = await validateRequest(templateUpdateBodySchema, request.body);

  await assertTagsInGroup(prisma, existing.groupId, body.tagIds);

  const template = await prisma.eventTemplate.update({
    where: { id: templateId },
    data: {
      ...(body.name !== undefined && { name: body.name }),
      ...(body.title !== undefined && { title: body.title }),
      ...(body.details !== undefined && { details: body.details }),
      ...(body.durationMinutes !== undefined && { durationMinutes: body.durationMinutes }),
      ...(body.location !== undefined && { location: body.location }),
      ...(body.maxAttendees !== undefined && { maxAttendees: body.maxAttendees }),
      ...(body.isPrivate !== undefined && { isPrivate: body.isPrivate }),
      ...(body.tagIds !== undefined && {
        tags: { set: body.tagIds.map((id) => ({ id })) },
      }),
    },
    include: templateInclude,
  });

  return reply.send({
    template: {
      ...template,
      isCreator: template.createdById === currentUser.id,
      isAdmin,
      createdAt: template.createdAt.toISOString(),
      updatedAt: template.updatedAt.toISOString(),
    },
  });
});

// DELETE /event-templates/:templateId — creator or admin
app.delete("/event-templates/:templateId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { templateId } = request.params as { templateId: string };

  const existing = await prisma.eventTemplate.findUnique({ where: { id: templateId }, select: { groupId: true, createdById: true } });
  if (!existing) return reply.status(404).send({ error: "Template not found", code: "NOT_FOUND" });

  const membership = await requireGroupMembership(prisma, currentUser.id, existing.groupId);
  const isAdmin = ["owner", "admin"].includes(membership.role);
  if (existing.createdById !== currentUser.id && !isAdmin) {
    return reply.status(403).send({ error: "Only the creator or an admin can delete this template", code: "FORBIDDEN" });
  }

  await prisma.eventTemplate.delete({ where: { id: templateId } });
  return reply.status(204).send();
});
