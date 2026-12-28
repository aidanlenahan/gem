import { randomBytes } from "crypto";
import { z } from "zod";
import { app } from "../app.js";
import { cache, prisma } from "../clients.js";
import { buildGroupInviteUrl } from "../lib/links.js";
import { escapeHtml, isMailConfigured, sendTransactionalEmail } from "../lib/mailer.js";
import { cleanUpFormerMember, dropLostChannelAccess } from "../lib/membership.js";
import { groupIdParamsSchema } from "../lib/params.js";
import { sanitizeForLog } from "../lib/text.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { requireGroupMembership, requireRole } from "../middleware/authorization.js";

const groupMemberBodySchema = z.object({
  email: schemas.email,
});

const groupMemberRemoveParamsSchema = z.object({
  groupId: schemas.id,
  userId: schemas.id,
});

const updateMemberRoleBodySchema = z.object({
  role: z.enum(["admin", "member"]),
});

const joinGroupBodySchema = z.object({
  inviteCode: z.string().length(12),
}).strict();

const memberApprovalParamsSchema = z.object({
  groupId: schemas.id,
  userId: schemas.id,
});

// DELETE /groups/:groupId/leave — any active member (non-owner) leaves the group
app.delete("/groups/:groupId/leave", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);

  if (membership.role === "owner") {
    return reply.status(403).send({ error: "Group owner cannot leave. Transfer ownership or delete the group.", code: "OWNER_CANNOT_LEAVE" });
  }

  await prisma.membership.delete({
    where: { userId_groupId: { userId: currentUser.id, groupId: params.groupId } },
  });

  await cleanUpFormerMember(currentUser.id, params.groupId);
  return reply.status(204).send();
});

app.post("/groups/:groupId/members", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);
  const body = await validateRequest(groupMemberBodySchema, request.body);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const invitedUser = await prisma.user.findUnique({
    where: { email: body.email },
    select: { id: true },
  });

  if (!invitedUser) {
    return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
  }

  const existing = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: invitedUser.id, groupId: params.groupId } },
  });

  if (existing) {
    return reply.status(409).send({ error: "User is already a member", code: "CONFLICT" });
  }

  const newMembership = await prisma.membership.create({
    data: {
      userId: invitedUser.id,
      groupId: params.groupId,
      role: "member",
    },
    include: {
      user: { select: { id: true, name: true } },
    },
  });

  await cache.del(`cache:groups:${invitedUser.id}`, `cache:group:${params.groupId}`);
  return reply.status(201).send({ membership: newMembership });
});

app.delete("/groups/:groupId/members/:userId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupMemberRemoveParamsSchema, request.params);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const target = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
  });

  if (!target) {
    return reply.status(404).send({ error: "Member not found", code: "NOT_FOUND" });
  }

  if (target.role === "owner") {
    return reply.status(403).send({ error: "Cannot remove the group owner", code: "FORBIDDEN" });
  }

  await prisma.membership.delete({
    where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
  });

  await cleanUpFormerMember(params.userId, params.groupId);

  await prisma.auditLog.create({
    data: {
      groupId: params.groupId,
      actorId: currentUser.id,
      action: "member_removed",
      targetUserId: params.userId,
    },
  });

  return reply.status(204).send();
});

app.patch("/groups/:groupId/members/:userId/role", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupMemberRemoveParamsSchema, request.params);
  const body = await validateRequest(updateMemberRoleBodySchema, request.body);

  const callerMembership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(callerMembership.role, ["owner"]);

  const target = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
  });

  if (!target) {
    return reply.status(404).send({ error: "Member not found", code: "NOT_FOUND" });
  }

  if (target.role === "owner") {
    return reply.status(403).send({ error: "Cannot change the owner's role", code: "FORBIDDEN" });
  }

  const updated = await prisma.membership.update({
    where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
    data: { role: body.role },
    include: {
      user: { select: { id: true, name: true, avatarUrl: true } },
    },
  });

  await prisma.auditLog.create({
    data: {
      groupId: params.groupId,
      actorId: currentUser.id,
      action: "role_changed",
      targetUserId: params.userId,
      meta: { from: target.role, to: body.role },
    },
  });
  await dropLostChannelAccess(params.userId, params.groupId);

  return reply.send({ membership: updated });
});

app.get("/groups/:groupId/members", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  const callerMembership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  const isOwnerOrAdmin = ["owner", "admin"].includes(callerMembership.role);

  const members = await prisma.membership.findMany({
    where: {
      groupId: params.groupId,
      // Non-owners only see active members; owners/admins see all (including pending)
      ...(isOwnerOrAdmin ? {} : { status: "active" }),
    },
    include: {
      user: { select: { id: true, email: true, name: true, username: true, avatarUrl: true, showEmail: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  reply.header("Cache-Control", "private, no-cache");
  return reply.send({
    members: members.map((m) => ({
      userId: m.user.id,
      ...(m.user.showEmail ? { email: m.user.email } : {}),
      name: m.user.name,
      username: m.user.username,
      avatarUrl: m.user.avatarUrl,
      role: m.role,
      status: m.status,
      mutedUntil: m.mutedUntil ?? null,
      joinedAt: m.createdAt,
    })),
  });
});

// GET /groups/:groupId/invite-code — any active member can retrieve the invite code
app.get("/groups/:groupId/invite-code", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  // Any active member can view the invite code; only admins/owners can regenerate it
  await requireGroupMembership(prisma, currentUser.id, params.groupId);

  let group = await prisma.group.findUnique({
    where: { id: params.groupId },
    select: { id: true, inviteCode: true },
  });

  if (!group) {
    return reply.status(404).send({ error: "Group not found", code: "NOT_FOUND" });
  }

  // Auto-generate a code if somehow the group has none (e.g. legacy data)
  if (!group.inviteCode) {
    group = await prisma.group.update({
      where: { id: params.groupId },
      data: { inviteCode: randomBytes(6).toString("hex") },
      select: { id: true, inviteCode: true },
    });
  }

  const inviteCode = group.inviteCode;
  if (!inviteCode) {
    throw new Error(`Group ${params.groupId} is missing an invite code after retrieval`);
  }

  return reply.send({
    groupId: params.groupId,
    inviteCode,
    inviteUrl: buildGroupInviteUrl(inviteCode),
  });
});

// POST /groups/:groupId/invite-code/regenerate — owner or admin regenerates the invite code
app.post("/groups/:groupId/invite-code/regenerate", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  const membership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const group = await prisma.group.update({
    where: { id: params.groupId },
    data: { inviteCode: randomBytes(6).toString("hex") },
    select: { id: true, inviteCode: true },
  });

  const inviteCode = group.inviteCode;
  if (!inviteCode) {
    throw new Error(`Group ${params.groupId} is missing an invite code after regeneration`);
  }

  await prisma.auditLog.create({
    data: {
      groupId: params.groupId,
      actorId: currentUser.id,
      action: "invite_regenerated",
    },
  });

  return reply.send({
    groupId: params.groupId,
    inviteCode,
    inviteUrl: buildGroupInviteUrl(inviteCode),
  });
});

// POST /groups/join — any authenticated user joins a group via invite code (creates pending membership)
app.post("/groups/join", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  if (currentUser.isDemo) return reply.status(403).send({ error: "Demo users cannot join existing groups.", code: "DEMO_RESTRICTED" });
  const body = await validateRequest(joinGroupBodySchema, request.body);

  const group = await prisma.group.findUnique({
    where: { inviteCode: body.inviteCode.toLowerCase() },
    select: { id: true, name: true, ownerId: true },
  });

  if (!group) {
    return reply.status(404).send({ error: "Invalid invite code", code: "INVALID_INVITE_CODE" });
  }

  const existing = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: currentUser.id, groupId: group.id } },
    select: { id: true, status: true },
  });

  if (existing) {
    if (existing.status === "active") {
      return reply.status(409).send({ error: "You are already a member of this group", code: "ALREADY_MEMBER" });
    }
    // Already has pending request
    return reply.status(409).send({ error: "You already have a pending join request for this group", code: "ALREADY_PENDING" });
  }

  await prisma.membership.create({
    data: {
      userId: currentUser.id,
      groupId: group.id,
      role: "member",
      status: "pending",
    },
  });

  await prisma.auditLog.create({
    data: {
      groupId: group.id,
      actorId: currentUser.id,
      action: "member_joined",
      targetUserId: currentUser.id,
    },
  });

  // Email the group owner to notify them of the join request
  const owner = await prisma.user.findUnique({
    where: { id: group.ownerId },
    select: { email: true, name: true },
  });

  if (owner) {
    const groupUrl = `${process.env.WEB_BASE_URL}/groups/${group.id}?tab=members`;
    await sendTransactionalEmail({
      to: owner.email,
      subject: `New join request for ${group.name}`,
      html: `
        <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 12px 0;">GEM</h2>
          <p style="margin:0 0 16px 0;"><strong>${escapeHtml(currentUser.name)}</strong> (${escapeHtml(currentUser.email)}) has requested to join your group <strong>${escapeHtml(group.name)}</strong>.</p>
          <p style="margin:0 0 20px 0;">You can approve or deny their request from the Members tab of your group.</p>
          <p style="margin:0 0 20px 0;">
            <a href="${groupUrl}" style="display:inline-block;background:#4f46e5;color:#ffffff;padding:12px 20px;text-decoration:none;border-radius:8px;font-weight:600;">Review Request</a>
          </p>
          <p style="color:#64748b;font-size:12px;margin:0;">You are receiving this because you are the owner of the group.</p>
        </div>
      `,
      text: `${currentUser.name} (${currentUser.email}) has requested to join your group "${group.name}".\n\nReview the request: ${groupUrl}`,
    });

    if (process.env.NODE_ENV !== "production") {
      app.log.info({ to: owner.email, requester: sanitizeForLog(currentUser.name), group: sanitizeForLog(group.name) }, "[DEV] Group join request email");
    }
  }

  await cache.del(`cache:groups:${currentUser.id}`);
  return reply.status(201).send({
    message: "Join request sent. The group owner will review your request.",
    groupId: group.id,
    groupName: group.name,
  });
});

// POST /groups/:groupId/members/:userId/approve — owner/admin approves a pending membership
app.post("/groups/:groupId/members/:userId/approve", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(memberApprovalParamsSchema, request.params);

  const callerMembership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(callerMembership.role, ["owner", "admin"]);

  const target = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
    include: { user: { select: { id: true, name: true, email: true } } },
  });

  if (!target) {
    return reply.status(404).send({ error: "Join request not found", code: "NOT_FOUND" });
  }

  if (target.status !== "pending") {
    return reply.status(409).send({ error: "Membership is not in pending state", code: "NOT_PENDING" });
  }

  const [updated, group] = await Promise.all([
    prisma.membership.update({
      where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
      data: { status: "active" },
      include: { user: { select: { id: true, name: true, avatarUrl: true } } },
    }),
    prisma.group.findUnique({ where: { id: params.groupId }, select: { name: true } }),
  ]);

  if (target.user && isMailConfigured()) {
    const groupUrl = `${process.env.WEB_BASE_URL}/groups/${params.groupId}`;
    await sendTransactionalEmail({
      to: target.user.email,
      subject: `You've been approved to join ${group?.name ?? "the group"}`,
      html: `
        <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 12px 0;">GEM</h2>
          <p style="margin:0 0 16px 0;">Your request to join <strong>${escapeHtml(group?.name ?? "the group")}</strong> has been <strong style="color:#22c55e;">approved</strong>!</p>
          <p style="margin:0 0 20px 0;">
            <a href="${groupUrl}" style="display:inline-block;background:#4f46e5;color:#ffffff;padding:12px 20px;text-decoration:none;border-radius:8px;font-weight:600;">Open Group</a>
          </p>
          <p style="color:#64748b;font-size:12px;margin:0;">You are receiving this because you requested to join this group.</p>
        </div>
      `,
      text: `Your request to join "${group?.name ?? "the group"}" has been approved!\n\nOpen the group: ${groupUrl}`,
    });
  }

  await Promise.all([
    prisma.auditLog.create({
      data: {
        groupId: params.groupId,
        actorId: currentUser.id,
        action: "member_approved",
        targetUserId: params.userId,
      },
    }),
    // Invalidate the approved user's groups list cache so they see active status on next fetch.
    cache.del(`cache:groups:${params.userId}`, `cache:group:${params.groupId}`),
  ]);

  return reply.send({
    membership: {
      userId: updated.user.id,
      name: updated.user.name,
      avatarUrl: updated.user.avatarUrl,
      role: updated.role,
      status: updated.status,
    },
  });
});

// POST /groups/:groupId/members/:userId/deny — owner/admin denies and removes a pending membership
app.post("/groups/:groupId/members/:userId/deny", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(memberApprovalParamsSchema, request.params);

  const callerMembership = await requireGroupMembership(prisma, currentUser.id, params.groupId);
  requireRole(callerMembership.role, ["owner", "admin"]);

  const target = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
    include: { user: { select: { id: true, name: true, email: true } } },
  });

  if (!target) {
    return reply.status(404).send({ error: "Join request not found", code: "NOT_FOUND" });
  }

  if (target.status !== "pending") {
    return reply.status(409).send({ error: "Membership is not in pending state", code: "NOT_PENDING" });
  }

  const [, group] = await Promise.all([
    prisma.membership.delete({
      where: { userId_groupId: { userId: params.userId, groupId: params.groupId } },
    }),
    prisma.group.findUnique({ where: { id: params.groupId }, select: { name: true } }),
  ]);

  if (target.user && isMailConfigured()) {
    await sendTransactionalEmail({
      to: target.user.email,
      subject: `Your join request for ${group?.name ?? "the group"} was not approved`,
      html: `
        <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 12px 0;">GEM</h2>
          <p style="margin:0 0 16px 0;">Your request to join <strong>${escapeHtml(group?.name ?? "the group")}</strong> was not approved at this time.</p>
          <p style="color:#64748b;font-size:12px;margin:0;">You are receiving this because you requested to join this group.</p>
        </div>
      `,
      text: `Your request to join "${group?.name ?? "the group"}" was not approved at this time.`,
    });
  }

  await prisma.auditLog.create({
    data: {
      groupId: params.groupId,
      actorId: currentUser.id,
      action: "member_denied",
      targetUserId: params.userId,
    },
  });

  return reply.status(204).send();
});

// DELETE /groups/:groupId/join-request — authenticated user cancels their own pending join request
app.delete("/groups/:groupId/join-request", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(groupIdParamsSchema, request.params);

  const membership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: currentUser.id, groupId: params.groupId } },
  });

  if (!membership) {
    return reply.status(404).send({ error: "No join request found", code: "NOT_FOUND" });
  }

  if (membership.status !== "pending") {
    return reply.status(409).send({ error: "Membership is not pending", code: "NOT_PENDING" });
  }

  await prisma.membership.delete({
    where: { userId_groupId: { userId: currentUser.id, groupId: params.groupId } },
  });

  await cache.del(`cache:groups:${currentUser.id}`);
  return reply.status(204).send();
});

// POST /groups/:groupId/members/:userId/mute — admin+ mutes a member (blocks chat messages)
app.post("/groups/:groupId/members/:userId/mute", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, userId } = request.params as { groupId: string; userId: string };
  const body = z.object({ durationHours: z.number().int().min(1).max(8760).optional() }).parse(request.body);

  const callerMembership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(callerMembership.role, ["owner", "admin"]);

  const target = await prisma.membership.findUnique({
    where: { userId_groupId: { userId, groupId } },
  });
  if (!target) {
    return reply.status(404).send({ error: "Member not found", code: "NOT_FOUND" });
  }
  if (target.role === "owner") {
    return reply.status(403).send({ error: "Cannot mute the group owner", code: "FORBIDDEN" });
  }

  const mutedUntil = body.durationHours
    ? new Date(Date.now() + body.durationHours * 3600 * 1000)
    : new Date(Date.now() + 100 * 365 * 24 * 3600 * 1000); // ~permanent

  await prisma.membership.update({
    where: { userId_groupId: { userId, groupId } },
    data: { mutedUntil },
  });

  await prisma.auditLog.create({
    data: {
      groupId,
      actorId: currentUser.id,
      action: "member_muted",
      targetUserId: userId,
    },
  });

  return reply.send({ message: "Member muted", mutedUntil });
});

// POST /groups/:groupId/members/:userId/unmute — admin+ removes mute
app.post("/groups/:groupId/members/:userId/unmute", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, userId } = request.params as { groupId: string; userId: string };

  const callerMembership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(callerMembership.role, ["owner", "admin"]);

  await prisma.membership.updateMany({
    where: { userId, groupId },
    data: { mutedUntil: null },
  });

  await prisma.auditLog.create({
    data: {
      groupId,
      actorId: currentUser.id,
      action: "member_unmuted",
      targetUserId: userId,
    },
  });

  return reply.send({ message: "Member unmuted" });
});

// GET /groups/:groupId/members/:userId/stats — caller must be active member
app.get("/groups/:groupId/members/:userId/stats", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, userId } = request.params as { groupId: string; userId: string };

  await requireGroupMembership(prisma, currentUser.id, groupId);

  const targetMembership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId, groupId } },
    select: { status: true },
  });
  if (!targetMembership || targetMembership.status !== "active") {
    return reply.status(404).send({ error: "Member not found", code: "NOT_FOUND" });
  }

  const [eventsCreated, rsvpCounts, photosUploaded] = await Promise.all([
    prisma.event.count({ where: { groupId, createdById: userId } }),
    prisma.rSVP.groupBy({
      by: ["status"],
      where: { userId, event: { groupId } },
      _count: { _all: true },
    }),
    prisma.mediaAsset.count({ where: { uploaderId: userId, event: { groupId } } }),
  ]);

  const rsvpByStatus: Record<string, number> = {};
  for (const r of rsvpCounts) {
    rsvpByStatus[r.status] = r._count._all;
  }

  return reply.send({
    eventsCreated,
    rsvpYes: rsvpByStatus["yes"] ?? 0,
    rsvpMaybe: rsvpByStatus["maybe"] ?? 0,
    rsvpNo: rsvpByStatus["no"] ?? 0,
    photosUploaded,
  });
});
