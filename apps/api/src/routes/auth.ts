import { randomBytes } from "crypto";
import { z } from "zod";
import { app } from "../app.js";
import { prisma, redis } from "../clients.js";
import { ADMIN_EMAILS } from "../config.js";
import { buildWelcomeEmail, sendEmailCode } from "../lib/authEmails.js";
import { disconnectSession } from "../lib/chat.js";
import { getWebLoginUrl } from "../lib/links.js";
import { chatIo } from "../lib/live.js";
import { isMailConfigured, sendTransactionalEmail } from "../lib/mailer.js";
import { generateOtpCode, hashOtp, hashPassword, verifyOtp, verifyPassword } from "../lib/secrets.js";
import {
  clearAuthCookie,
  clearRefreshCookie,
  REFRESH_GRACE_SECONDS,
  refreshKey,
  startSession,
} from "../lib/sessions.js";
import { schemas, validateRequest } from "../lib/validation.js";

const devTokenSchema = z.object({
  email: schemas.email,
});

const registerBodySchema = z.object({
  firstName: z.string().min(1).max(15),
  lastName: z.string().min(1).max(15),
  email: schemas.email.max(30),
  password: z.string().min(8).max(32).regex(
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/,
    "Password must have at least one uppercase letter, one lowercase letter, and one number"
  ),
  birthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Birthdate must be in YYYY-MM-DD format"),
  betaCode: z.string().min(1).max(100).optional(),
  inviteToken: z.string().min(1).max(64).optional(),
}).strict();

const loginBodySchema = z.object({
  emailOrUsername: z.string().min(1).max(255),
  password: z.string().min(1).max(128),
});

const verifyEmailBodySchema = z.object({
  userId: schemas.id,
  code: z.string().length(6).regex(/^\d{6}$/),
});

const verifyEmailLinkBodySchema = z.object({
  token: z.string().min(64).max(64),
});

const resendVerificationBodySchema = z.object({
  userId: schemas.id,
});

const requestLoginCodeBodySchema = z.object({
  email: schemas.email,
});

const verifyLoginCodeBodySchema = z.object({
  email: schemas.email,
  code: z.string().length(6).regex(/^\d{6}$/),
});

const verifyLoginLinkBodySchema = z.object({
  email: schemas.email,
  token: z.string().min(64).max(64),
});

const devTokenRateLimitMax = Number.parseInt(process.env.DEV_TOKEN_RATE_LIMIT_MAX ?? "", 10);
const effectiveDevTokenRateLimitMax = Number.isFinite(devTokenRateLimitMax)
  ? devTokenRateLimitMax
  : process.env.NODE_ENV === "production"
    ? 10
    : 1000;

app.post("/auth/dev-token", { config: { rateLimit: { max: effectiveDevTokenRateLimitMax, timeWindow: "1 minute" } } }, async (request, reply) => {
  if (process.env.NODE_ENV === "production") {
    return reply.status(404).send({ error: "Not found" });
  }

  const body = await validateRequest(devTokenSchema, request.body);

  const user = await prisma.user.findUnique({
    where: { email: body.email },
    select: { id: true, email: true, name: true, username: true, avatarUrl: true, theme: true },
  });

  if (!user) {
    return reply.status(404).send({
      error: "User not found for dev token",
      code: "NOT_FOUND",
    });
  }

  await startSession(reply, user.id);
  return reply.send({ user: { ...user, isAdmin: ADMIN_EMAILS.includes(user.email.toLowerCase()) } });
});

// ============================================================================
// Auth Routes — Logout
// ============================================================================

app.post("/auth/logout", async (request, reply) => {
  const refreshToken = request.cookies["refresh_token"];
  if (refreshToken) await redis.del(refreshKey(refreshToken));
  const accessToken = request.cookies["gem_token"];
  if (accessToken) disconnectSession(chatIo, accessToken);
  clearAuthCookie(reply);
  clearRefreshCookie(reply);
  return reply.send({ ok: true });
});

app.post("/auth/refresh", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const rawToken = request.cookies["refresh_token"];
  if (!rawToken) {
    return reply.status(401).send({ error: "No refresh token", code: "NO_REFRESH_TOKEN" });
  }

  // Failed attempts leave the cookies alone: a slower duplicate request must not
  // wipe the new cookies that another one just received.
  const key = refreshKey(rawToken);
  const stored = await redis.get(key);
  if (!stored) {
    return reply.status(401).send({ error: "Refresh token expired or already used", code: "REFRESH_INVALID" });
  }

  const session = JSON.parse(stored) as { userId: string; ver?: number; rotated?: boolean };
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { tokenVersion: true },
  });
  if (!user || user.tokenVersion !== (session.ver ?? 0)) {
    await redis.del(key);
    return reply.status(401).send({ error: "Session ended", code: "SESSION_REVOKED" });
  }

  if (!session.rotated) {
    await redis.set(key, JSON.stringify({ ...session, rotated: true }), "EX", REFRESH_GRACE_SECONDS);
  }
  await startSession(reply, session.userId);
  return reply.send({ ok: true });
});

// ============================================================================
// Auth Routes — Registration and Login
// ============================================================================

const registrationBetaRequired = process.env.REGISTRATION_BETA_REQUIRED === "true";

app.post("/auth/register", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(registerBodySchema, request.body);

  // Check email uniqueness
  const existingEmail = await prisma.user.findUnique({
    where: { email: body.email },
    select: { id: true },
  });
  if (existingEmail) {
    return reply.status(409).send({ error: "Email already in use", code: "EMAIL_TAKEN" });
  }

  // Validate invite link token if provided (independent of the beta gate)
  if (body.inviteToken) {
    const inviteLink = await prisma.betaCode.findUnique({ where: { code: body.inviteToken } });
    if (!inviteLink || inviteLink.type !== "invite_link") {
      return reply.status(403).send({ error: "Invalid invite link", code: "INVITE_LINK_INVALID" });
    }
    if (inviteLink.expiresAt && inviteLink.expiresAt < new Date()) {
      return reply.status(403).send({ error: "This invite link has expired", code: "INVITE_LINK_EXPIRED" });
    }
    if (inviteLink.singleUse && inviteLink.usedAt !== null) {
      return reply.status(403).send({ error: "This invite link has already been used", code: "INVITE_LINK_USED" });
    }
    (request as any)._inviteLinkId = inviteLink.id;
  }

  // Invite code check (typed beta codes — only enforced when gate is on)
  if (registrationBetaRequired && !body.inviteToken) {
    if (!body.betaCode) {
      return reply.status(403).send({
        error: "An invite code is required to register",
        code: "BETA_CODE_REQUIRED",
      });
    }
    // Check persistent code first (Redis override ?? env var)
    const redisOverride = await redis.get("admin:registration_invite_code");
    const persistentCode = redisOverride ?? process.env.REGISTRATION_INVITE_CODE;
    const normalizedBetaCode = body.betaCode.trim().toUpperCase();
    const matchesPersistent = persistentCode && normalizedBetaCode === persistentCode.trim().toUpperCase();

    // Check one-time DB code
    const oneTimeCode = !matchesPersistent
      ? await prisma.betaCode.findUnique({ where: { code: normalizedBetaCode } })
      : null;
    const matchesOneTime = oneTimeCode && oneTimeCode.type === "registration" && oneTimeCode.usedAt === null;

    if (!matchesPersistent && !matchesOneTime) {
      return reply.status(403).send({
        error: "Invalid invite code",
        code: "BETA_CODE_INVALID",
      });
    }

    // If it was a one-time code, consume it inside the transaction below
    if (matchesOneTime) {
      (request as any)._registrationOneTimeCodeId = oneTimeCode!.id;
    }
  }

  // Age gate: must be 13 or older
  const birthdateObj = new Date(body.birthdate);
  if (isNaN(birthdateObj.getTime())) {
    return reply.status(400).send({ error: "Invalid birthdate", code: "INVALID_BIRTHDATE" });
  }
  const ageCutoff = new Date();
  ageCutoff.setFullYear(ageCutoff.getFullYear() - 13);
  if (birthdateObj > ageCutoff) {
    return reply.status(400).send({ error: "You must be at least 13 years old to create an account", code: "AGE_REQUIREMENT_NOT_MET" });
  }

  const fullName = `${body.firstName} ${body.lastName}`;
  const baseUsername = (body.firstName + body.lastName).toLowerCase().replace(/[^a-z0-9]/g, "");

  // Ensure username uniqueness — append suffix if needed
  let username = baseUsername;
  let suffix = 1;
  while (true) {
    const taken = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!taken) break;
    username = `${baseUsername}${suffix}`;
    suffix++;
  }

  const passwordHash = await hashPassword(body.password);

  const user = await prisma.$transaction(async (tx) => {
    const newUser = await tx.user.create({
      data: {
        name: fullName,
        email: body.email,
        username,
        passwordHash,
        emailVerified: false,
        birthdate: birthdateObj,
        birthdateSet: true,
      },
      select: { id: true, email: true, name: true, username: true, avatarUrl: true, theme: true },
    });

    // If a one-time registration code was used, consume it now (inside transaction)
    const oneTimeCodeId = (request as any)._registrationOneTimeCodeId;
    if (oneTimeCodeId) {
      await tx.betaCode.update({
        where: { id: oneTimeCodeId },
        data: { usedById: newUser.id, usedAt: new Date() },
      });
    }

    // Record first use of an invite link (for tracking; enforces single-use on next attempt)
    const inviteLinkId = (request as any)._inviteLinkId;
    if (inviteLinkId) {
      await tx.betaCode.updateMany({
        where: { id: inviteLinkId, usedAt: null },
        data: { usedById: newUser.id, usedAt: new Date() },
      });
    }

    return newUser;
  });

  // Store 6-digit OTP in Redis (10 min TTL), hashed with SHA-256
  const otpCode = generateOtpCode();
  await redis.setex(`verify:email:${user.id}`, 600, hashOtp(otpCode));

  // Magic link token valid for 24 hours
  const verifyLinkToken = randomBytes(32).toString("hex");
  await redis.setex(`verify:link:${verifyLinkToken}`, 86400, user.id);
  const verifyUrl = new URL(`${(process.env.WEB_BASE_URL || "").replace(/\/$/, "")}/verify-email`);
  verifyUrl.searchParams.set("userId", user.id);
  verifyUrl.searchParams.set("token", verifyLinkToken);

  await sendEmailCode(
    user.email,
    otpCode,
    "Verify your GEM account",
    "Enter this code to verify your email address:",
    {
      actionUrl: verifyUrl.toString(),
      actionLabel: "Verify email",
      actionText: "Or click to verify instantly:",
    }
  );

  return reply.status(201).send({
    message: "Account created. Check your email for a verification code.",
    userId: user.id,
    emailSent: true,
  });
});

app.post("/auth/verify-email", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(verifyEmailBodySchema, request.body);

  const stored = await redis.get(`verify:email:${body.userId}`);
  if (!stored) {
    return reply.status(400).send({ error: "Invalid or expired verification code", code: "INVALID_CODE" });
  }
  if (!verifyOtp(body.code, stored)) {
    const failKey = `otp:failures:email:${body.userId}`;
    const failures = await redis.incr(failKey);
    if (failures === 1) await redis.expire(failKey, 600);
    if (failures >= 5) await redis.del(`verify:email:${body.userId}`, failKey);
    return reply.status(400).send({ error: "Invalid or expired verification code", code: "INVALID_CODE" });
  }

  const user = await prisma.user.update({
    where: { id: body.userId },
    data: { emailVerified: true, emailVerificationToken: null },
    select: { id: true, email: true, name: true, username: true, avatarUrl: true, theme: true },
  });

  await redis.del(`verify:email:${body.userId}`);
  await redis.del(`verify:cooldown:${body.userId}`);

  if (isMailConfigured()) {
    const webBase = (process.env.WEB_BASE_URL || "").replace(/\/$/, "");
    const welcome = buildWelcomeEmail(user.name, webBase);
    sendTransactionalEmail({ to: user.email, subject: "Welcome to Gem!", ...welcome }).catch(() => {});
  }

  await startSession(reply, user.id);
  return reply.send({ user: { ...user, isAdmin: ADMIN_EMAILS.includes(user.email.toLowerCase()) } });
});

app.post("/auth/verify-email-link", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(verifyEmailLinkBodySchema, request.body);

  const userId = await redis.get(`verify:link:${body.token}`);
  if (!userId) {
    return reply.status(400).send({ error: "Invalid or expired verification link", code: "INVALID_LINK" });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, username: true, avatarUrl: true, theme: true, emailVerified: true },
  });
  if (!user) {
    return reply.status(400).send({ error: "Invalid or expired verification link", code: "INVALID_LINK" });
  }

  const wasJustVerified = !user.emailVerified;
  if (wasJustVerified) {
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true, emailVerificationToken: null },
    });
    await redis.del(`verify:email:${user.id}`);
    await redis.del(`verify:cooldown:${user.id}`);
  }
  await redis.del(`verify:link:${body.token}`);

  if (wasJustVerified && isMailConfigured()) {
    const webBase = (process.env.WEB_BASE_URL || "").replace(/\/$/, "");
    const welcome = buildWelcomeEmail(user.name, webBase);
    sendTransactionalEmail({ to: user.email, subject: "Welcome to Gem!", ...welcome }).catch(() => {});
  }

  const { emailVerified: _ev, ...safeUser } = user;
  await startSession(reply, safeUser.id);
  return reply.send({ user: { ...safeUser, isAdmin: ADMIN_EMAILS.includes(safeUser.email.toLowerCase()) } });
});

app.post("/auth/resend-verification", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(resendVerificationBodySchema, request.body);

  const cooldown = await redis.get(`verify:cooldown:${body.userId}`);
  if (cooldown) {
    const ttl = await redis.ttl(`verify:cooldown:${body.userId}`);
    return reply.status(429).send({
      error: "Please wait before resending",
      code: "RESEND_COOLDOWN",
      secondsRemaining: ttl,
    });
  }

  const user = await prisma.user.findUnique({
    where: { id: body.userId },
    select: { id: true, email: true, emailVerified: true },
  });
  if (!user || user.emailVerified) {
    return reply.status(400).send({ error: "User not found or already verified", code: "INVALID_REQUEST" });
  }

  const otpCode = generateOtpCode();
  await redis.setex(`verify:email:${body.userId}`, 600, hashOtp(otpCode));
  await redis.setex(`verify:cooldown:${body.userId}`, 60, "1");

  const verifyLinkToken = randomBytes(32).toString("hex");
  await redis.setex(`verify:link:${verifyLinkToken}`, 86400, body.userId);
  const verifyUrl = new URL(`${(process.env.WEB_BASE_URL || "").replace(/\/$/, "")}/verify-email`);
  verifyUrl.searchParams.set("userId", body.userId);
  verifyUrl.searchParams.set("token", verifyLinkToken);

  await sendEmailCode(
    user.email,
    otpCode,
    "Verify your GEM account",
    "Enter this code to verify your email address:",
    {
      actionUrl: verifyUrl.toString(),
      actionLabel: "Verify email",
      actionText: "Or click to verify instantly:",
    }
  );

  return reply.send({ message: "Verification code resent" });
});

app.post("/auth/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(loginBodySchema, request.body);

  // P1 security: Per-account login lockout after 10 failed attempts
  const normalizedEmail = body.emailOrUsername.toLowerCase();
  const lockKey = `login:failures:${normalizedEmail}`;
  const lockoutTtl = 15 * 60; // 15-minute window

  const failureCount = await redis.get(lockKey);
  if (failureCount && parseInt(failureCount) > 10) {
    const ttl = await redis.ttl(lockKey);
    return reply.status(429).send({
      error: "Account temporarily locked due to too many failed login attempts. Try again later.",
      code: "ACCOUNT_LOCKED",
      retryAfterSeconds: ttl > 0 ? ttl : lockoutTtl,
    });
  }

  // Accept email or @username
  const isEmail = body.emailOrUsername.includes("@");
  const user = isEmail
    ? await prisma.user.findUnique({
        where: { email: body.emailOrUsername },
        select: {
          id: true, email: true, name: true, username: true,
          avatarUrl: true, theme: true, passwordHash: true, emailVerified: true,
        },
      })
    : await prisma.user.findUnique({
        where: { username: body.emailOrUsername },
        select: {
          id: true, email: true, name: true, username: true,
          avatarUrl: true, theme: true, passwordHash: true, emailVerified: true,
        },
      });

  const invalidCreds = { error: "Invalid email or password", code: "INVALID_CREDENTIALS" };

  if (!user || !user.passwordHash) {
    // Track failed attempt
    const failures = await redis.incr(lockKey);
    if (failures === 1) {
      await redis.expire(lockKey, lockoutTtl);
    }
    return reply.status(401).send(invalidCreds);
  }

  const valid = await verifyPassword(body.password, user.passwordHash);
  if (!valid) {
    // Track failed attempt
    const failures = await redis.incr(lockKey);
    if (failures === 1) {
      await redis.expire(lockKey, lockoutTtl);
    }
    return reply.status(401).send(invalidCreds);
  }

  // Clear failure counter on successful login
  await redis.del(lockKey);

  if (!user.emailVerified) {
    return reply.status(403).send({
      error: "Email not verified. Check your inbox for a verification code.",
      code: "EMAIL_NOT_VERIFIED",
      userId: user.id,
    });
  }

  const { passwordHash: _omit, emailVerified: _ev, ...safeUser } = user;
  await startSession(reply, safeUser.id);
  return reply.send({ user: { ...safeUser, isAdmin: ADMIN_EMAILS.includes(safeUser.email.toLowerCase()) } });
});

app.post("/auth/request-login-code", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(requestLoginCodeBodySchema, request.body);

  // Always return 200 to avoid user enumeration (don't reveal if email exists)
  const user = await prisma.user.findUnique({
    where: { email: body.email },
    select: { id: true, email: true, emailVerified: true },
  });

  if (user) {
    const cooldown = await redis.get(`login:cooldown:${user.id}`);
    if (!cooldown) {
      const otpCode = generateOtpCode();
      const linkToken = randomBytes(32).toString("hex");
      const previousLinkToken = await redis.get(`login:link:user:${user.id}`);

      if (previousLinkToken) {
        await redis.del(`login:link:${previousLinkToken}`);
      }

      await redis.setex(`login:code:${user.id}`, 600, hashOtp(otpCode));
      await redis.setex(`login:link:${linkToken}`, 600, user.id);
      await redis.setex(`login:link:user:${user.id}`, 600, linkToken);
      await redis.setex(`login:cooldown:${user.id}`, 60, "1");
      const loginUrl = new URL(getWebLoginUrl());
      loginUrl.searchParams.set("email", user.email);
      loginUrl.searchParams.set("loginToken", linkToken);
      await sendEmailCode(
        user.email,
        otpCode,
        "Your GEM sign-in code",
        "Use this code to sign in to GEM, or tap the secure temporary link below:",
        {
          actionUrl: loginUrl.toString(),
          actionLabel: "Sign in instantly",
          actionText: "Secure sign-in link:",
        }
      );
    }
  }

  return reply.send({ message: "If that email exists, a sign-in code has been sent." });
});

app.post("/auth/verify-login-link", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(verifyLoginLinkBodySchema, request.body);

  const user = await prisma.user.findUnique({
    where: { email: body.email },
    select: { id: true, email: true, name: true, username: true, avatarUrl: true, theme: true, emailVerified: true },
  });

  if (!user) {
    return reply.status(401).send({ error: "Invalid or expired sign-in link", code: "INVALID_LOGIN_LINK" });
  }

  const linkUserId = await redis.get(`login:link:${body.token}`);
  const activeLinkToken = await redis.get(`login:link:user:${user.id}`);
  if (!linkUserId || linkUserId !== user.id || activeLinkToken !== body.token) {
    return reply.status(401).send({ error: "Invalid or expired sign-in link", code: "INVALID_LOGIN_LINK" });
  }

  await redis.del(`login:link:${body.token}`);
  await redis.del(`login:link:user:${user.id}`);
  await redis.del(`login:code:${user.id}`);
  await redis.del(`login:cooldown:${user.id}`);

  if (!user.emailVerified) {
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true },
    });
    await redis.del(`verify:email:${user.id}`);
  }

  const { emailVerified: _ev, ...safeUser } = user;
  await startSession(reply, safeUser.id);
  return reply.send({ user: { ...safeUser, isAdmin: ADMIN_EMAILS.includes(safeUser.email.toLowerCase()) } });
});

app.post("/auth/verify-login-code", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const body = await validateRequest(verifyLoginCodeBodySchema, request.body);

  const user = await prisma.user.findUnique({
    where: { email: body.email },
    select: { id: true, email: true, name: true, username: true, avatarUrl: true, theme: true, emailVerified: true },
  });

  if (!user) {
    return reply.status(401).send({ error: "Invalid code", code: "INVALID_CODE" });
  }

  const stored = await redis.get(`login:code:${user.id}`);
  if (!stored) {
    return reply.status(401).send({ error: "Invalid or expired code", code: "INVALID_CODE" });
  }
  if (!verifyOtp(body.code, stored)) {
    const failKey = `otp:failures:login:${user.id}`;
    const failures = await redis.incr(failKey);
    if (failures === 1) await redis.expire(failKey, 600);
    if (failures >= 5) await redis.del(`login:code:${user.id}`, failKey);
    return reply.status(401).send({ error: "Invalid or expired code", code: "INVALID_CODE" });
  }

  await redis.del(`login:code:${user.id}`);
  const activeLinkToken = await redis.get(`login:link:user:${user.id}`);
  if (activeLinkToken) {
    await redis.del(`login:link:${activeLinkToken}`);
  }
  await redis.del(`login:link:user:${user.id}`);
  await redis.del(`login:cooldown:${user.id}`);

  // If user hadn't verified email yet, email-code login verifies them
  if (!user.emailVerified) {
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true },
    });
    await redis.del(`verify:email:${user.id}`);
  }

  const { emailVerified: _ev, ...safeUser } = user;
  await startSession(reply, safeUser.id);
  return reply.send({ user: { ...safeUser, isAdmin: ADMIN_EMAILS.includes(safeUser.email.toLowerCase()) } });
});
