import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { z } from "zod";
import { app } from "../app.js";
import { cache, prisma, s3 } from "../clients.js";
import { ADMIN_EMAILS, s3Bucket } from "../config.js";
import { validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";

const updateUserBodySchema = z.object({
  name: z.string().min(1).max(255).optional(),
  username: z.string().min(2).max(40).regex(/^[a-zA-Z0-9_]+$/).optional(),
  bio: z.string().max(200).nullable().optional(),
  avatarUrl: z.string().url().nullable().optional(),
  showEmail: z.boolean().optional(),
  onboardingDone: z.boolean().optional(),
  theme: z.string().regex(/^(dark|light)(:(indigo|violet|sky|emerald|rose|amber))?$/).optional(),
  birthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Birthdate must be in YYYY-MM-DD format").optional(),
}).strict();

// ============================================================================
// User Profile Routes
// ============================================================================

app.get("/users/me", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);

  const meCacheKey = `cache:userme:${currentUser.id}`;
  const cachedMe = await cache.get(meCacheKey);
  if (cachedMe) return reply.send(cachedMe);

  const user = await prisma.user.findUnique({
    where: { id: currentUser.id },
    select: { id: true, email: true, name: true, username: true, usernameChangedAt: true, avatarUrl: true, theme: true, showEmail: true, onboardingDone: true, birthdate: true, birthdateSet: true, createdAt: true },
  });

  const isAdmin = ADMIN_EMAILS.length > 0 && ADMIN_EMAILS.includes(currentUser.email.toLowerCase());
  const meResult = { user: { ...user, isAdmin } };
  await cache.set(meCacheKey, meResult, 60);
  return reply.send(meResult);
});

app.get("/users/:username", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { username } = request.params as { username: string };

  const user = await prisma.user.findUnique({
    where: { username },
    select: { id: true, name: true, username: true, bio: true, avatarUrl: true, createdAt: true, showEmail: true, email: true },
  });

  if (!user) {
    return reply.status(404).send({ error: "User not found.", code: "USER_NOT_FOUND" });
  }

  // Mutual groups: groups where both the viewer and the profile user are active members
  const mutualMemberships = await prisma.membership.findMany({
    where: {
      userId: user.id,
      status: "active",
      group: {
        memberships: { some: { userId: currentUser.id, status: "active" } },
      },
    },
    select: {
      group: { select: { id: true, name: true, avatarUrl: true, statsEnabled: true } },
    },
  });

  return reply.send({
    user: {
      id: user.id,
      name: user.name,
      username: user.username,
      bio: user.bio,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
      ...(user.showEmail ? { email: user.email } : {}),
      mutualGroups: mutualMemberships.map((m) => m.group),
    },
  });
});

app.patch("/users/me", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const body = await validateRequest(updateUserBodySchema, request.body);

  const dataToUpdate: Record<string, unknown> = {};
  if (body.name !== undefined) dataToUpdate.name = body.name;
  if (body.bio !== undefined) dataToUpdate.bio = body.bio;
  if (body.avatarUrl !== undefined) dataToUpdate.avatarUrl = body.avatarUrl;
  if (body.theme !== undefined) dataToUpdate.theme = body.theme;
  if (body.showEmail !== undefined) dataToUpdate.showEmail = body.showEmail;
  if (body.onboardingDone !== undefined) dataToUpdate.onboardingDone = body.onboardingDone;

  // When avatarUrl changes, delete the old S3 object (avatars only — keyed under avatars/)
  if (body.avatarUrl !== undefined) {
    const existingUser = await prisma.user.findUnique({
      where: { id: currentUser.id },
      select: { avatarUrl: true },
    });
    const oldUrl = existingUser?.avatarUrl;
    if (oldUrl && oldUrl !== body.avatarUrl) {
      // Extract the object key: everything after /{bucket}/
      const bucketPrefix = `/${s3Bucket}/`;
      const keyIdx = oldUrl.indexOf(bucketPrefix);
      if (keyIdx !== -1) {
        const oldKey = oldUrl.slice(keyIdx + bucketPrefix.length);
        if (oldKey.startsWith("avatars/")) {
          try {
            await s3.send(new DeleteObjectCommand({ Bucket: s3Bucket, Key: oldKey }));
          } catch (err) {
            app.log.warn({ err, oldKey }, "Failed to delete old avatar from S3");
          }
        }
      }
    }
  }

  if (body.birthdate !== undefined) {
    const birthdateDate = new Date(body.birthdate);
    if (isNaN(birthdateDate.getTime())) {
      return reply.status(400).send({ error: "Invalid birthdate", code: "INVALID_BIRTHDATE" });
    }
    const ageCutoff = new Date();
    ageCutoff.setFullYear(ageCutoff.getFullYear() - 13);
    if (birthdateDate > ageCutoff) {
      return reply.status(400).send({ error: "Birthdate must be at least 13 years in the past", code: "AGE_REQUIREMENT_NOT_MET" });
    }
    const existing = await prisma.user.findUnique({
      where: { id: currentUser.id },
      select: { birthdateSet: true },
    });
    if (existing?.birthdateSet) {
      return reply.status(422).send({ error: "Birthdate has already been set and cannot be changed.", code: "BIRTHDATE_ALREADY_SET" });
    }
    dataToUpdate.birthdate = birthdateDate;
    dataToUpdate.birthdateSet = true;
  }

  if (body.username !== undefined) {
    const existing = await prisma.user.findUnique({
      where: { id: currentUser.id },
      select: { username: true, usernameChangedAt: true },
    });
    if (existing?.username !== null && existing?.usernameChangedAt) {
      const oneYearAgo = new Date();
      oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
      if (existing.usernameChangedAt > oneYearAgo) {
        const nextAllowed = new Date(existing.usernameChangedAt);
        nextAllowed.setFullYear(nextAllowed.getFullYear() + 1);
        return reply.status(422).send({
          error: "Username can only be changed once per year.",
          code: "USERNAME_CHANGE_TOO_SOON",
          nextAllowedAt: nextAllowed.toISOString(),
        });
      }
    }
    const conflict = await prisma.user.findUnique({ where: { username: body.username } });
    if (conflict && conflict.id !== currentUser.id) {
      return reply.status(409).send({ error: "Username already taken.", code: "USERNAME_TAKEN" });
    }
    dataToUpdate.username = body.username;
    dataToUpdate.usernameChangedAt = new Date();
  }

  const user = await prisma.user.update({
    where: { id: currentUser.id },
    data: dataToUpdate,
    select: { id: true, email: true, name: true, username: true, usernameChangedAt: true, bio: true, avatarUrl: true, theme: true, showEmail: true, onboardingDone: true, birthdate: true, birthdateSet: true, createdAt: true },
  });

  await cache.del(`cache:userme:${currentUser.id}`);
  return reply.send({ user });
});

// ============================================================================
// User Mute Routes (per-user notification silencing)
// ============================================================================

// POST /users/:userId/mute — current user mutes another user
app.post("/users/:userId/mute", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { userId } = request.params as { userId: string };

  if (userId === currentUser.id) {
    return reply.status(400).send({ error: "Cannot mute yourself.", code: "CANNOT_MUTE_SELF" });
  }

  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!target) {
    return reply.status(404).send({ error: "User not found.", code: "USER_NOT_FOUND" });
  }

  await prisma.userMute.upsert({
    where: { muterId_mutedId: { muterId: currentUser.id, mutedId: userId } },
    create: { muterId: currentUser.id, mutedId: userId },
    update: {},
  });

  return reply.status(200).send({ muted: true });
});

// DELETE /users/:userId/mute — current user unmutes another user
app.delete("/users/:userId/mute", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { userId } = request.params as { userId: string };

  await prisma.userMute.deleteMany({
    where: { muterId: currentUser.id, mutedId: userId },
  });

  return reply.status(200).send({ muted: false });
});

// GET /users/muted — list users that the current user has muted
app.get("/users/muted", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);

  const mutes = await prisma.userMute.findMany({
    where: { muterId: currentUser.id },
    select: {
      mutedId: true,
      createdAt: true,
      muted: { select: { id: true, name: true, username: true, avatarUrl: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return reply.send({ mutedUsers: mutes.map((m) => ({ ...m.muted, mutedAt: m.createdAt })) });
});
