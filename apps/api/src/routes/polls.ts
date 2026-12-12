import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../generated/prisma/index.js";
import { requireAuth } from "../middleware/auth.js";
import { requireGroupMembership } from "../middleware/authorization.js";
import { z } from "zod";
import { schemas, validateRequest } from "../lib/validation.js";
import { pollCreateBodySchema, pollUpdateBodySchema, pollVoteBodySchema } from "../lib/requestSchemas.js";

/** Group polls: create, read, edit, delete, and yes/no/maybe votes per option. */
export function registerPollRoutes(app: FastifyInstance, prisma: PrismaClient) {
  const groupParams = z.object({ groupId: schemas.id });
  const pollParams = z.object({ pollId: schemas.id });
  const optionParams = z.object({ pollId: schemas.id, optionId: schemas.id });

  function formatPoll(poll: {
    id: string;
    groupId: string;
    question: string;
    closedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    createdById: string | null;
    createdBy: { id: string; name: string; avatarUrl: string | null } | null;
    options: Array<{
      id: string;
      order: number;
      title: string;
      dateTime: Date | null;
      description: string | null;
      location: string | null;
      votes: Array<{ userId: string; answer: string }>;
    }>;
  }, currentUserId: string, isAdmin: boolean) {
    return {
      id: poll.id,
      groupId: poll.groupId,
      question: poll.question,
      closedAt: poll.closedAt?.toISOString() ?? null,
      createdAt: poll.createdAt.toISOString(),
      updatedAt: poll.updatedAt.toISOString(),
      createdBy: poll.createdBy ? { id: poll.createdBy.id, name: poll.createdBy.name, avatarUrl: poll.createdBy.avatarUrl } : null,
      isCreator: poll.createdById === currentUserId,
      isAdmin,
      options: poll.options
        .sort((a, b) => a.order - b.order)
        .map((opt) => {
          const yes = opt.votes.filter((v) => v.answer === "yes").length;
          const no = opt.votes.filter((v) => v.answer === "no").length;
          const maybe = opt.votes.filter((v) => v.answer === "maybe").length;
          const myVote = opt.votes.find((v) => v.userId === currentUserId);
          return {
            id: opt.id,
            order: opt.order,
            title: opt.title,
            dateTime: opt.dateTime?.toISOString() ?? null,
            description: opt.description,
            location: opt.location,
            votes: { yes, no, maybe, myAnswer: myVote?.answer ?? null },
          };
        }),
    };
  }

  const pollInclude = {
    createdBy: { select: { id: true, name: true, avatarUrl: true } },
    options: {
      include: { votes: { select: { userId: true, answer: true } } },
    },
  } as const;

  // GET /groups/:groupId/polls
  app.get("/groups/:groupId/polls", async (request, reply) => {
    const currentUser = await requireAuth(request, reply, prisma);
    const { groupId } = await validateRequest(groupParams, request.params);
    const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
    const isAdmin = ["owner", "admin"].includes(membership.role);

    const polls = await prisma.poll.findMany({
      where: { groupId },
      orderBy: { createdAt: "desc" },
      include: pollInclude,
    });

    return reply.send({ polls: polls.map((p) => formatPoll(p, currentUser.id, isAdmin)) });
  });

  // POST /groups/:groupId/polls
  app.post("/groups/:groupId/polls", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const currentUser = await requireAuth(request, reply, prisma);
    const { groupId } = await validateRequest(groupParams, request.params);
    await requireGroupMembership(prisma, currentUser.id, groupId);

    const body = await validateRequest(pollCreateBodySchema, request.body);

    const poll = await prisma.poll.create({
      data: {
        groupId,
        createdById: currentUser.id,
        question: body.question,
        options: {
          create: body.options.map((opt, i) => ({
            order: i + 1,
            title: opt.title,
            dateTime: opt.dateTime ? new Date(opt.dateTime) : null,
            description: opt.description ?? null,
            location: opt.location ?? null,
          })),
        },
      },
      include: pollInclude,
    });

    return reply.status(201).send({ poll: formatPoll(poll, currentUser.id, false) });
  });

  // GET /polls/:pollId
  app.get("/polls/:pollId", async (request, reply) => {
    const currentUser = await requireAuth(request, reply, prisma);
    const { pollId } = await validateRequest(pollParams, request.params);

    const poll = await prisma.poll.findUnique({ where: { id: pollId }, include: pollInclude });
    if (!poll) return reply.status(404).send({ error: "Poll not found", code: "NOT_FOUND" });

    const membership = await requireGroupMembership(prisma, currentUser.id, poll.groupId);
    const isAdmin = ["owner", "admin"].includes(membership.role);

    return reply.send({ poll: formatPoll(poll, currentUser.id, isAdmin) });
  });

  // PATCH /polls/:pollId — creator or admin can edit
  app.patch("/polls/:pollId", async (request, reply) => {
    const currentUser = await requireAuth(request, reply, prisma);
    const { pollId } = await validateRequest(pollParams, request.params);

    const existing = await prisma.poll.findUnique({ where: { id: pollId }, select: { groupId: true, createdById: true } });
    if (!existing) return reply.status(404).send({ error: "Poll not found", code: "NOT_FOUND" });

    const membership = await requireGroupMembership(prisma, currentUser.id, existing.groupId);
    const isAdmin = ["owner", "admin"].includes(membership.role);
    if (existing.createdById !== currentUser.id && !isAdmin) {
      return reply.status(403).send({ error: "Only the creator or an admin can edit this poll", code: "FORBIDDEN" });
    }

    const body = await validateRequest(pollUpdateBodySchema, request.body);
    const { question, options } = body;

    await prisma.$transaction(async (tx) => {
      if (question !== undefined) {
        await tx.poll.update({ where: { id: pollId }, data: { question } });
      }
      if (options !== undefined) {
        await tx.pollOption.deleteMany({ where: { pollId } });
        await tx.pollOption.createMany({
          data: options.map((opt, i) => ({
            pollId,
            order: i + 1,
            title: opt.title,
            dateTime: opt.dateTime ? new Date(opt.dateTime) : null,
            description: opt.description ?? null,
            location: opt.location ?? null,
          })),
        });
      }
    });

    const updated = await prisma.poll.findUnique({ where: { id: pollId }, include: pollInclude });
    return reply.send({ poll: formatPoll(updated!, currentUser.id, isAdmin) });
  });

  // DELETE /polls/:pollId — creator or admin
  app.delete("/polls/:pollId", async (request, reply) => {
    const currentUser = await requireAuth(request, reply, prisma);
    const { pollId } = await validateRequest(pollParams, request.params);

    const poll = await prisma.poll.findUnique({ where: { id: pollId }, select: { groupId: true, createdById: true } });
    if (!poll) return reply.status(404).send({ error: "Poll not found", code: "NOT_FOUND" });

    const membership = await requireGroupMembership(prisma, currentUser.id, poll.groupId);
    const isAdmin = ["owner", "admin"].includes(membership.role);
    if (poll.createdById !== currentUser.id && !isAdmin) {
      return reply.status(403).send({ error: "Only the creator or an admin can delete this poll", code: "FORBIDDEN" });
    }

    await prisma.poll.delete({ where: { id: pollId } });
    return reply.status(204).send();
  });

  // POST /polls/:pollId/options/:optionId/vote — upsert vote (yes / no / maybe)
  app.post("/polls/:pollId/options/:optionId/vote", async (request, reply) => {
    const currentUser = await requireAuth(request, reply, prisma);
    const { pollId, optionId } = await validateRequest(optionParams, request.params);
    const body = await validateRequest(pollVoteBodySchema, request.body);

    const option = await prisma.pollOption.findUnique({ where: { id: optionId }, select: { pollId: true } });
    if (!option || option.pollId !== pollId) return reply.status(404).send({ error: "Option not found", code: "NOT_FOUND" });

    const poll = await prisma.poll.findUnique({ where: { id: pollId }, select: { groupId: true, closedAt: true } });
    if (!poll) return reply.status(404).send({ error: "Poll not found", code: "NOT_FOUND" });
    if (poll.closedAt && poll.closedAt < new Date()) return reply.status(409).send({ error: "Poll is closed", code: "POLL_CLOSED" });

    await requireGroupMembership(prisma, currentUser.id, poll.groupId);

    await prisma.pollVote.upsert({
      where: { optionId_userId: { optionId, userId: currentUser.id } },
      create: { optionId, userId: currentUser.id, answer: body.answer },
      update: { answer: body.answer },
    });

    return reply.status(204).send();
  });

  // DELETE /polls/:pollId/options/:optionId/vote — remove vote
  app.delete("/polls/:pollId/options/:optionId/vote", async (request, reply) => {
    const currentUser = await requireAuth(request, reply, prisma);
    const { pollId, optionId } = await validateRequest(optionParams, request.params);

    const option = await prisma.pollOption.findUnique({ where: { id: optionId }, select: { pollId: true } });
    if (!option || option.pollId !== pollId) return reply.status(404).send({ error: "Option not found", code: "NOT_FOUND" });

    const poll = await prisma.poll.findUnique({ where: { id: pollId }, select: { groupId: true, closedAt: true } });
    if (!poll) return reply.status(404).send({ error: "Poll not found", code: "NOT_FOUND" });
    if (poll.closedAt && poll.closedAt < new Date()) return reply.status(409).send({ error: "Poll is closed", code: "POLL_CLOSED" });

    await requireGroupMembership(prisma, currentUser.id, poll.groupId);

    await prisma.pollVote.deleteMany({ where: { optionId, userId: currentUser.id } });
    return reply.status(204).send();
  });
}
