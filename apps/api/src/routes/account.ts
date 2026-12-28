import { randomBytes } from "crypto";
import { z } from "zod";
import { app } from "../app.js";
import { cache, prisma, redis } from "../clients.js";
import { disconnectUser } from "../lib/chat.js";
import { chatIo } from "../lib/live.js";
import { sendTransactionalEmail } from "../lib/mailer.js";
import { generateOtpCode, hashOtp, hashPassword, verifyOtp, verifyPassword } from "../lib/secrets.js";
import { endAllSessions, startSession } from "../lib/sessions.js";
import { deleteEventFiles, deleteUploadedFile } from "../lib/upload.js";
import { schemas, validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";

const forgotPasswordBodySchema = z.object({
  email: schemas.email,
});

const verifyResetCodeBodySchema = z.object({
  email: schemas.email,
  code: z.string().length(6).regex(/^\d{6}$/),
});

const resetPasswordBodySchema = z.object({
  token: z.string().min(64).max(64),
  password: z.string().min(8).max(32).regex(
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/,
    "Password must have at least one uppercase letter, one lowercase letter, and one number"
  ),
});

app.post("/auth/forgot-password", { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (request, reply) => {
  const body = await validateRequest(forgotPasswordBodySchema, request.body);

  const user = await prisma.user.findUnique({
    where: { email: body.email },
    select: { id: true, email: true },
  });

  if (user) {
    // Invalidate any existing unused tokens for this user first
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    const rawToken = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await prisma.passwordResetToken.create({
      data: { userId: user.id, token: rawToken, expiresAt },
    });

    // Also generate a 6-digit OTP so the user can verify directly on the page
    const otpCode = generateOtpCode();
    await redis.setex(`reset:code:${user.id}`, 3600, hashOtp(otpCode));

    const resetUrl = `${process.env.WEB_BASE_URL}/reset-password?token=${rawToken}`;

    await sendTransactionalEmail({
      to: user.email,
      subject: "Reset your GEM password",
      html: `
        <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 12px 0;">GEM</h2>
          <p style="margin:0 0 20px 0;">We received a request to reset your password. You can reset it by clicking the button below <strong>or</strong> by entering the 6-digit code on the reset page. Both expire in 1 hour.</p>
          <p style="margin:0 0 8px 0;">
            <a href="${resetUrl}" style="display:inline-block;background:#4f46e5;color:#ffffff;padding:12px 20px;text-decoration:none;border-radius:8px;font-weight:600;">Reset Password</a>
          </p>
          <p style="margin:0 0 20px 0;color:#64748b;font-size:13px;">Or enter this 6-digit code on the page where you requested the reset:</p>
          <div style="font-size:36px;font-weight:700;letter-spacing:12px;color:#ffffff;background:#1e293b;padding:16px 24px;border-radius:8px;display:inline-block;margin:0 0 20px 0;">${otpCode}</div>
          <p style="color:#64748b;font-size:12px;margin:0;">If you did not request a password reset, you can safely ignore this email. The link and code will expire automatically.</p>
        </div>
      `,
      text: `Reset your GEM password\n\nClick this link to reset your password (expires in 1 hour):\n${resetUrl}\n\nOr enter this 6-digit code on the page where you requested the reset: ${otpCode}\n\nIf you did not request this, ignore this email.`,
    });

    if (process.env.NODE_ENV !== "production") {
      app.log.info({ to: user.email, resetUrl, otpCode }, "[DEV] Password reset link + code");
    }
  }

  // Anti-enumeration: always return 200 regardless of whether email exists
  return reply.send({ message: "If that email is registered, a reset link has been sent." });
});

app.post("/auth/verify-reset-code", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (request, reply) => {
  const body = await validateRequest(verifyResetCodeBodySchema, request.body);

  const invalidError = { error: "Invalid or expired code", code: "INVALID_CODE" };

  const user = await prisma.user.findUnique({
    where: { email: body.email },
    select: { id: true },
  });

  if (!user) {
    return reply.status(401).send(invalidError);
  }

  const stored = await redis.get(`reset:code:${user.id}`);
  if (!stored || !verifyOtp(body.code, stored)) {
    return reply.status(401).send(invalidError);
  }

  // Find the active reset token to hand back to the client
  const record = await prisma.passwordResetToken.findFirst({
    where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
    select: { token: true },
    orderBy: { expiresAt: "desc" },
  });

  if (!record) {
    return reply.status(401).send(invalidError);
  }

  // Consume the Redis code so it can't be reused
  await redis.del(`reset:code:${user.id}`);

  return reply.send({ token: record.token });
});

app.post("/auth/reset-password", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (request, reply) => {
  const body = await validateRequest(resetPasswordBodySchema, request.body);

  const record = await prisma.passwordResetToken.findUnique({
    where: { token: body.token },
    select: { id: true, userId: true, expiresAt: true, usedAt: true },
  });

  if (!record || record.usedAt !== null || record.expiresAt < new Date()) {
    return reply.status(400).send({ error: "Invalid or expired reset link", code: "INVALID_TOKEN" });
  }

  const passwordHash = await hashPassword(body.password);

  await prisma.$transaction([
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
  ]);
  await endAllSessions(record.userId);

  return reply.send({ message: "Password updated. You can now sign in." });
});

// ============================================================================
// Account Management Routes (change password, change email, delete account)
// ============================================================================

// POST /auth/change-password — change password while authenticated (requires current password)
app.post("/auth/change-password", { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  if (currentUser.isDemo) return reply.status(403).send({ error: "Not available in demo mode.", code: "DEMO_RESTRICTED" });

  const body = await validateRequest(
    z.object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(8).max(72).regex(
        /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/,
        "Password must have at least one uppercase letter, one lowercase letter, and one number"
      ),
    }),
    request.body
  );

  const user = await prisma.user.findUnique({
    where: { id: currentUser.id },
    select: { passwordHash: true },
  });

  if (!user?.passwordHash) {
    return reply.status(400).send({ error: "No password set on this account.", code: "NO_PASSWORD" });
  }

  const valid = await verifyPassword(body.currentPassword, user.passwordHash);
  if (!valid) {
    return reply.status(401).send({ error: "Current password is incorrect.", code: "WRONG_PASSWORD" });
  }

  const newHash = await hashPassword(body.newPassword);
  await prisma.user.update({ where: { id: currentUser.id }, data: { passwordHash: newHash } });
  await endAllSessions(currentUser.id);
  await startSession(reply, currentUser.id);

  return reply.send({ message: "Password updated successfully." });
});

// POST /auth/change-email — initiate email change (requires password; sends OTP to new address)
app.post("/auth/change-email", { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  if (currentUser.isDemo) return reply.status(403).send({ error: "Not available in demo mode.", code: "DEMO_RESTRICTED" });

  const body = await validateRequest(
    z.object({
      password: z.string().min(1),
      newEmail: z.string().email("Invalid email address").toLowerCase(),
    }),
    request.body
  );

  const user = await prisma.user.findUnique({
    where: { id: currentUser.id },
    select: { passwordHash: true, email: true },
  });

  if (!user?.passwordHash) {
    return reply.status(400).send({ error: "No password set on this account.", code: "NO_PASSWORD" });
  }

  const valid = await verifyPassword(body.password, user.passwordHash);
  if (!valid) {
    return reply.status(401).send({ error: "Password is incorrect.", code: "WRONG_PASSWORD" });
  }

  if (body.newEmail === user.email.toLowerCase()) {
    return reply.status(400).send({ error: "New email is the same as your current email.", code: "SAME_EMAIL" });
  }

  const conflict = await prisma.user.findUnique({ where: { email: body.newEmail } });
  if (conflict) {
    return reply.status(409).send({ error: "That email address is already in use.", code: "EMAIL_TAKEN" });
  }

  const code = generateOtpCode();
  const redisKey = `email-change:${currentUser.id}`;
  await redis.set(redisKey, JSON.stringify({ newEmail: body.newEmail, code }), "EX", 3600);

  await sendTransactionalEmail({
    to: body.newEmail,
    subject: "Confirm your new GEM email address",
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
        <h2 style="margin:0 0 16px 0;font-size:20px;color:#1e293b">Confirm your new email</h2>
        <p style="margin:0 0 20px 0;color:#475569">Enter this 6-digit code on GEM to confirm your new email address. It expires in 1 hour.</p>
        <div style="background:#f1f5f9;border-radius:8px;padding:20px;text-align:center;font-size:32px;font-weight:700;letter-spacing:6px;color:#1e293b;margin-bottom:20px">${code}</div>
        <p style="color:#94a3b8;font-size:12px;margin:0">If you did not request this change, you can safely ignore this email.</p>
      </div>
    `,
    text: `Your GEM email change code is: ${code}\n\nThis code expires in 1 hour. If you did not request this, ignore this email.`,
  });

  return reply.send({ message: "Verification code sent to your new email address." });
});

// POST /auth/verify-email-change — confirm the OTP and update email
app.post("/auth/verify-email-change", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  if (currentUser.isDemo) return reply.status(403).send({ error: "Not available in demo mode.", code: "DEMO_RESTRICTED" });

  const body = await validateRequest(
    z.object({ code: z.string().length(6) }),
    request.body
  );

  const redisKey = `email-change:${currentUser.id}`;
  const raw = await redis.get(redisKey);
  if (!raw) {
    return reply.status(400).send({ error: "No pending email change found or it has expired.", code: "NO_PENDING_CHANGE" });
  }

  const { newEmail, code } = JSON.parse(raw) as { newEmail: string; code: string };
  if (body.code !== code) {
    return reply.status(401).send({ error: "Incorrect verification code.", code: "WRONG_CODE" });
  }

  const conflict = await prisma.user.findUnique({ where: { email: newEmail } });
  if (conflict && conflict.id !== currentUser.id) {
    await redis.del(redisKey);
    return reply.status(409).send({ error: "That email address is now taken by another account.", code: "EMAIL_TAKEN" });
  }

  await prisma.user.update({
    where: { id: currentUser.id },
    data: { email: newEmail, emailVerified: true },
  });
  await redis.del(redisKey);

  return reply.send({ message: "Email address updated successfully.", newEmail });
});

// POST /auth/request-account-deletion — verify password and send OTP to current email
app.post("/auth/request-account-deletion", { config: { rateLimit: { max: 3, timeWindow: "10 minutes" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  if (currentUser.isDemo) return reply.status(403).send({ error: "Not available in demo mode.", code: "DEMO_RESTRICTED" });

  const body = await validateRequest(
    z.object({ password: z.string().min(1) }),
    request.body
  );

  const user = await prisma.user.findUnique({
    where: { id: currentUser.id },
    select: { passwordHash: true, email: true },
  });

  if (!user?.passwordHash) {
    return reply.status(400).send({ error: "No password set on this account.", code: "NO_PASSWORD" });
  }

  const valid = await verifyPassword(body.password, user.passwordHash);
  if (!valid) {
    return reply.status(401).send({ error: "Password is incorrect.", code: "WRONG_PASSWORD" });
  }

  const code = generateOtpCode();
  const redisKey = `account-deletion:${currentUser.id}`;
  await redis.set(redisKey, code, "EX", 900); // 15 minutes

  await sendTransactionalEmail({
    to: user.email,
    subject: "Confirm your GEM account deletion",
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
        <h2 style="margin:0 0 16px 0;font-size:20px;color:#1e293b">Confirm account deletion</h2>
        <p style="margin:0 0 20px 0;color:#475569">We received a request to permanently delete your GEM account. Enter this 6-digit code to confirm. It expires in 15 minutes.</p>
        <div style="background:#f1f5f9;border-radius:8px;padding:20px;text-align:center;font-size:32px;font-weight:700;letter-spacing:6px;color:#1e293b;margin-bottom:20px">${code}</div>
        <p style="color:#94a3b8;font-size:12px;margin:0">If you did not request this, you can safely ignore this email. Your account will not be deleted.</p>
      </div>
    `,
    text: `Your GEM account deletion code is: ${code}\n\nThis code expires in 15 minutes. If you did not request this, ignore this email.`,
  });

  return reply.send({ message: "Verification code sent to your email address." });
});

// DELETE /users/me — permanently delete the authenticated user's account (requires email OTP)
/** A leaving owner's groups go to the longest-standing admin, else member. Empty ones are deleted. */
async function handOverOwnedGroups(userId: string) {
  const owned = await prisma.membership.findMany({
    where: { userId, role: "owner" },
    select: { groupId: true },
  });
  for (const { groupId } of owned) {
    const others = await prisma.membership.findMany({
      where: { groupId, userId: { not: userId }, status: "active" },
      orderBy: { createdAt: "asc" },
      select: { id: true, userId: true, role: true },
    });
    const heir = others.find((m) => m.role === "owner") ?? others.find((m) => m.role === "admin") ?? others[0];
    if (heir) {
      await prisma.$transaction([
        prisma.membership.update({ where: { id: heir.id }, data: { role: "owner" } }),
        prisma.group.update({ where: { id: groupId }, data: { ownerId: heir.userId } }),
      ]);
      await cache.del(`cache:groups:${heir.userId}`, `cache:group:${groupId}`);
    } else {
      const events = await prisma.event.findMany({ where: { groupId }, select: { id: true } });
      await prisma.group.delete({ where: { id: groupId } });
      for (const event of events) deleteEventFiles(event.id);
    }
  }
}

app.delete("/users/me", { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  if (currentUser.isDemo) return reply.status(403).send({ error: "Not available in demo mode.", code: "DEMO_RESTRICTED" });

  const body = await validateRequest(
    z.object({ code: z.string().length(6) }),
    request.body
  );

  const redisKey = `account-deletion:${currentUser.id}`;
  const storedCode = await redis.get(redisKey);
  if (!storedCode) {
    return reply.status(400).send({ error: "No pending deletion request found or it has expired.", code: "NO_PENDING_DELETION" });
  }

  if (body.code !== storedCode) {
    return reply.status(401).send({ error: "Incorrect verification code.", code: "WRONG_CODE" });
  }

  await redis.del(redisKey);

  // Delete all media files uploaded by this user before removing the DB records.
  const userMedia = await prisma.mediaAsset.findMany({
    where: { uploaderId: currentUser.id },
    select: { id: true, url: true, thumbUrl: true },
  });
  for (const asset of userMedia) {
    deleteUploadedFile(asset.url, asset.thumbUrl);
  }
  await prisma.mediaAsset.deleteMany({ where: { uploaderId: currentUser.id } });

  await handOverOwnedGroups(currentUser.id);

  // Cascade deletes handle all remaining related records via onDelete: Cascade.
  await prisma.user.delete({ where: { id: currentUser.id } });
  disconnectUser(chatIo, currentUser.id);

  return reply.status(204).send();
});
