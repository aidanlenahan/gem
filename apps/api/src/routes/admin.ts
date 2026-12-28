import { randomBytes } from "crypto";
import { z } from "zod";
import { app } from "../app.js";
import { prisma, redis } from "../clients.js";
import { deliverEmail, escapeHtml, getMailProvider, isMailConfigured, sendTransactionalEmail } from "../lib/mailer.js";
import { getGlobalMediaUsedBytes } from "../lib/mediaStorage.js";
import { formatBytes, MEDIA_GLOBAL_MAX_BYTES } from "../lib/upload.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAdminEmail } from "../middleware/admin.js";
import { requireAuth } from "../middleware/auth.js";

const useBetaCodeBodySchema = z.object({
  code: z.string().min(1).max(100),
  type: z.enum(["registration", "group_creation"]),
});

const createBetaCodeBodySchema = z.object({
  code: z.string().min(4).max(100).optional(),
  type: z.enum(["registration", "group_creation"]),
  count: z.number().int().min(1).max(100).optional(),
});

// ============================================================================
// Beta Code Routes
// ============================================================================

app.post("/admin/beta-codes", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(createBetaCodeBodySchema, request.body);

  // Only allow users with BETA_ADMIN_SECRET header to generate codes
  const adminSecret = process.env.BETA_ADMIN_SECRET;
  const providedSecret = (request.headers as Record<string, string>)["x-admin-secret"];
  if (!adminSecret || providedSecret !== adminSecret) {
    return reply.status(403).send({ error: "Access denied" });
  }

  const count = body.count ?? 1;
  const codes = [];
  for (let i = 0; i < count; i++) {
    const code = body.code && count === 1
      ? body.code
      : randomBytes(6).toString("hex").toUpperCase().slice(0, 12);
    const betaCode = await prisma.betaCode.create({
      data: { code, type: body.type },
    });
    codes.push(betaCode);
  }

  return reply.status(201).send({ codes });
});

app.post("/beta/validate", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(useBetaCodeBodySchema, request.body);

  const betaCode = await prisma.betaCode.findUnique({ where: { code: body.code.trim().toUpperCase() } });

  if (!betaCode || betaCode.type !== body.type || betaCode.usedAt !== null) {
    return reply.status(400).send({ error: "Invalid or already used code.", code: "INVALID_BETA_CODE" });
  }

  return reply.send({ valid: true, type: betaCode.type });
});

const updateDevConfigBodySchema = z.object({
  registrationInviteCode: z.string().min(1).max(64).optional(),
  groupCreationInviteCode: z.string().min(1).max(64).optional(),
  mediaUploadEnabled: z.boolean().optional(),
  mediaUploadCode: z.string().max(64).optional(),
});

const createDevGroupCodeBodySchema = z.object({
  count: z.number().int().min(1).max(20).optional(),
});

const createInviteLinkBodySchema = z.object({
  expiresAt: z.string().datetime().optional(),
  singleUse: z.boolean().default(false),
});

// GET /admin/dev/config — fetch current developer configuration
app.get("/admin/dev/config", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);

  // Registration invite code: Redis override takes priority over env var
  const redisRegCode = await redis.get("admin:registration_invite_code");
  const registrationInviteCode = redisRegCode ?? process.env.REGISTRATION_INVITE_CODE ?? "";

  // Group creation persistent code: Redis override takes priority over env var
  const redisGroupCode = await redis.get("admin:group_creation_invite_code");
  const groupCreationInviteCode = redisGroupCode ?? process.env.GROUP_CREATION_INVITE_CODE ?? "";

  // Unused one-time group creation codes
  const groupCodes = await prisma.betaCode.findMany({
    where: { type: "group_creation", usedAt: null },
    select: { id: true, code: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });

  // Unused one-time registration codes
  const registrationCodes = await prisma.betaCode.findMany({
    where: { type: "registration", usedAt: null },
    select: { id: true, code: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  // Active invite links (not yet single-use-consumed; may be expired by time)
  const inviteLinks = await prisma.betaCode.findMany({
    where: { type: "invite_link", OR: [{ singleUse: false }, { usedAt: null }] },
    select: { id: true, code: true, expiresAt: true, singleUse: true, usedAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  const mediaUploadEnabled = (await redis.get("admin:media_upload_enabled")) === "true";
  const mediaUploadCode = (await redis.get("admin:media_upload_code")) ?? "";

  // Global media storage stats
  const globalMediaUsed = await getGlobalMediaUsedBytes();

  return reply.send({
    registrationInviteCode,
    groupCreationInviteCode,
    registrationBetaRequired: process.env.REGISTRATION_BETA_REQUIRED === "true",
    groupCreationBetaRequired: process.env.GROUP_CREATION_BETA_REQUIRED === "true",
    groupCodes,
    registrationCodes,
    inviteLinks,
    mediaUploadEnabled,
    mediaUploadCode,
    mediaStorage: {
      usedBytes: globalMediaUsed,
      maxBytes: MEDIA_GLOBAL_MAX_BYTES,
      usedFormatted: formatBytes(globalMediaUsed),
      maxFormatted: formatBytes(MEDIA_GLOBAL_MAX_BYTES),
    },
  });
});

// PATCH /admin/dev/config — update registration and/or group creation invite codes
app.patch("/admin/dev/config", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);
  const body = await validateRequest(updateDevConfigBodySchema, request.body);

  if (body.registrationInviteCode !== undefined) {
    const code = body.registrationInviteCode.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 64);
    if (code.length < 4) {
      return reply.status(400).send({ error: "Code must be at least 4 characters", code: "INVALID_CODE" });
    }
    await redis.set("admin:registration_invite_code", code);
  }

  if (body.groupCreationInviteCode !== undefined) {
    const code = body.groupCreationInviteCode.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 64);
    if (code.length < 4) {
      return reply.status(400).send({ error: "Code must be at least 4 characters", code: "INVALID_CODE" });
    }
    await redis.set("admin:group_creation_invite_code", code);
  }

  if (body.mediaUploadEnabled !== undefined) {
    await redis.set("admin:media_upload_enabled", body.mediaUploadEnabled ? "true" : "false");
  }

  if (body.mediaUploadCode !== undefined) {
    const code = body.mediaUploadCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 64);
    if (code.length === 0) {
      await redis.del("admin:media_upload_code");
    } else if (code.length < 4) {
      return reply.status(400).send({ error: "Media upload code must be at least 4 characters", code: "INVALID_CODE" });
    } else {
      await redis.set("admin:media_upload_code", code);
    }
  }

  // Return updated config
  const registrationInviteCode = await redis.get("admin:registration_invite_code")
    ?? process.env.REGISTRATION_INVITE_CODE ?? "";
  const groupCreationInviteCode = await redis.get("admin:group_creation_invite_code")
    ?? process.env.GROUP_CREATION_INVITE_CODE ?? "";
  const mediaUploadEnabled = (await redis.get("admin:media_upload_enabled")) === "true";
  const mediaUploadCode = (await redis.get("admin:media_upload_code")) ?? "";

  return reply.send({ registrationInviteCode, groupCreationInviteCode, mediaUploadEnabled, mediaUploadCode });
});

// POST /admin/dev/group-codes — generate new group creation codes
app.post("/admin/dev/group-codes", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);
  const body = await validateRequest(createDevGroupCodeBodySchema, request.body);

  const count = body.count ?? 1;
  const codes = [];
  for (let i = 0; i < count; i++) {
    const code = randomBytes(6).toString("hex").toUpperCase().slice(0, 12);
    const betaCode = await prisma.betaCode.create({
      data: { code, type: "group_creation" },
    });
    codes.push(betaCode);
  }

  return reply.status(201).send({ codes });
});

// DELETE /admin/dev/group-codes/:id — delete (revoke) a group creation code
app.delete("/admin/dev/group-codes/:id", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);
  const params = await validateRequest(z.object({ id: schemas.id }), request.params);

  await prisma.betaCode.delete({ where: { id: params.id } });

  return reply.send({ success: true });
});

// POST /admin/dev/registration-codes — generate new one-time registration codes
app.post("/admin/dev/registration-codes", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);
  const body = await validateRequest(createDevGroupCodeBodySchema, request.body);

  const count = body.count ?? 1;
  const codes = [];
  for (let i = 0; i < count; i++) {
    const code = randomBytes(6).toString("hex").toUpperCase().slice(0, 12);
    const betaCode = await prisma.betaCode.create({
      data: { code, type: "registration" },
    });
    codes.push(betaCode);
  }

  return reply.status(201).send({ codes });
});

// DELETE /admin/dev/registration-codes/:id — delete (revoke) a one-time registration code
app.delete("/admin/dev/registration-codes/:id", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);
  const params = await validateRequest(z.object({ id: schemas.id }), request.params);

  await prisma.betaCode.delete({ where: { id: params.id } });

  return reply.send({ success: true });
});

// POST /admin/dev/invite-links — create a new invite link
app.post("/admin/dev/invite-links", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);
  const body = await validateRequest(createInviteLinkBodySchema, request.body);

  const token = randomBytes(16).toString("hex");
  const link = await prisma.betaCode.create({
    data: {
      code: token,
      type: "invite_link",
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      singleUse: body.singleUse,
    },
    select: { id: true, code: true, expiresAt: true, singleUse: true, usedAt: true, createdAt: true },
  });

  return reply.status(201).send({ link });
});

// DELETE /admin/dev/invite-links/:id — revoke an invite link
app.delete("/admin/dev/invite-links/:id", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);
  const params = await validateRequest(z.object({ id: schemas.id }), request.params);

  await prisma.betaCode.delete({ where: { id: params.id } });

  return reply.send({ success: true });
});

// GET /admin/dev/email-debug/config — SMTP configuration status (no secrets)
app.get("/admin/dev/email-debug/config", async (request, reply) => {
  await requireAdminEmail(request, reply, prisma);

  const provider = getMailProvider();
  const viaCloudflare = provider === "cloudflare";
  return reply.send({
    provider,
    smtpConfigured: isMailConfigured(),
    smtpHost: viaCloudflare ? "api.cloudflare.com (Email Sending)" : process.env.SMTP_HOST ?? null,
    smtpPort: viaCloudflare ? 443 : process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : null,
    smtpUser: viaCloudflare ? `account ${process.env.CLOUDFLARE_ACCOUNT_ID}` : process.env.SMTP_USER ?? null,
    emailFrom: process.env.EMAIL_FROM ?? null,
    nodeEnv: process.env.NODE_ENV ?? "development",
  });
});

const emailDebugSendBodySchema = z.object({
  to: z.string().email({ message: "Invalid recipient email" }),
  subject: z.string().min(1).max(200).optional(),
  body: z.string().max(5000).optional(),
});

// POST /admin/dev/email-debug/send — send a test email
app.post("/admin/dev/email-debug/send", async (request, reply) => {
  const currentUser = await requireAdminEmail(request, reply, prisma);
  const body = await validateRequest(emailDebugSendBodySchema, request.body);

  const subject = body.subject ?? "GEM Test Email";
  const textBody = body.body ?? `This is a test email sent from the GEM developer panel.\n\nSent by: ${currentUser.email}\nTimestamp: ${new Date().toISOString()}`;
  const htmlBody = `<p>${escapeHtml(textBody).replace(/\n/g, "<br>")}</p>`;

  let smtpError: string | null = null;
  const smtpConfigured = isMailConfigured();

  // Use deliverEmail (which throws) so provider failures are visible in the debug UI.
  if (smtpConfigured) {
    try {
      await deliverEmail({ to: body.to, subject, html: htmlBody, text: textBody });
    } catch (err) {
      smtpError = (err as Error).message;
    }
  } else {
    await sendTransactionalEmail({
      to: body.to,
      subject,
      html: htmlBody,
      text: textBody,
    });
  }

  return reply.send({
    success: smtpError === null,
    smtpConfigured,
    simulated: !smtpConfigured,
    to: body.to,
    subject,
    sentAt: new Date().toISOString(),
    error: smtpError,
  });
});
