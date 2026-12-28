import { createReadStream } from "fs";
import { stat } from "fs/promises";
import { join, relative, resolve, sep } from "path";
import { z } from "zod";
import { app } from "../app.js";
import { cache, prisma, redis } from "../clients.js";
import { forgetCachedEvent } from "../lib/eventCache.js";
import {
  getGlobalMediaUsedBytes,
  getGroupMediaSettings,
  getGroupMediaUsedBytes,
  isMediaUploadGloballyEnabled,
  publicUploadUrl,
  sendUploadError,
} from "../lib/mediaStorage.js";
import { updateEventParamsSchema } from "../lib/params.js";
import {
  deleteUploadedFile,
  formatBytes,
  MEDIA_GLOBAL_MAX_BYTES,
  MEDIA_GROUP_DEFAULT_LIMIT_BYTES,
  MEDIA_GROUP_MAX_LIMIT_BYTES,
  readUpload,
  saveAvatar,
  savePhoto,
  UPLOAD_DIR,
} from "../lib/upload.js";
import { validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { canAccessEvent, requireGroupMembership, requireRole } from "../middleware/authorization.js";

const mediaListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

// ---------------------------------------------------------------------------
// GET /uploads/* — serve local media files
// ---------------------------------------------------------------------------

app.get("/uploads/*", { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);

  const relativePath = (request.params as Record<string, string>)["*"];
  if (!relativePath) {
    return reply.status(400).send({ error: "Invalid path" });
  }

  const absPath = resolve(join(UPLOAD_DIR, relativePath)); // nosemgrep: javascript.express.security.audit.express-path-join-resolve-traversal.express-path-join-resolve-traversal
  if (!absPath.startsWith(resolve(UPLOAD_DIR) + "/")) {
    return reply.status(400).send({ error: "Invalid path" });
  }
  // Event photos follow the event: members only, and invitees only when it's private
  const [area, eventId] = relative(resolve(UPLOAD_DIR), absPath).split(sep);
  if (area === "media") await canAccessEvent(prisma, eventId, currentUser.id);

  try {
    const fileStat = await stat(absPath);
    if (!fileStat.isFile()) return reply.status(404).send({ error: "Not found" });

    // Derive MIME from extension stored in filename (set from signature at upload time)
    const ext = absPath.split(".").pop()?.toLowerCase() ?? "";
    const mimeMap: Record<string, string> = {
      jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    };
    const contentType = mimeMap[ext] ?? "application/octet-stream";

    reply.header("Content-Type", contentType);
    reply.header("Content-Length", fileStat.size);
    // Browser only. A shared cache like Cloudflare would serve these without the checks above.
    reply.header("Cache-Control", "private, max-age=86400, immutable");
    reply.header("CDN-Cache-Control", "no-store");
    // Allow cross-origin image loading (overrides helmet's same-origin default)
    reply.header("Cross-Origin-Resource-Policy", "cross-origin");
    return reply.send(createReadStream(absPath)); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
  } catch {
    return reply.status(404).send({ error: "Not found" });
  }
});

app.post("/users/me/avatar", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  if (currentUser.isDemo) return reply.status(403).send({ error: "Media uploads are not available in demo mode.", code: "DEMO_RESTRICTED" });

  const data = await request.file();
  if (!data) return reply.status(400).send({ error: "No file uploaded", code: "NO_FILE" });

  let avatarPath: string;
  try {
    avatarPath = await saveAvatar(await readUpload(data.file));
  } catch (err) {
    return sendUploadError(reply, err);
  }

  // Delete old avatar file if it was a local upload (URL may be absolute or relative)
  const existingUser = await prisma.user.findUnique({ where: { id: currentUser.id }, select: { avatarUrl: true } });
  deleteUploadedFile(existingUser?.avatarUrl ?? null);

  const avatarUrl = publicUploadUrl(avatarPath);

  await prisma.user.update({ where: { id: currentUser.id }, data: { avatarUrl } });

  await cache.del(`cache:userme:${currentUser.id}`);
  return reply.status(201).send({ avatarUrl });
});

// POST /media/avatar-upload-url — legacy endpoint, now returns 410
app.post("/media/avatar-upload-url", async (_request, reply) => {
  return reply.status(410).send({ error: "This endpoint has been replaced. Use POST /users/me/avatar with multipart/form-data.", code: "GONE" });
});

// ---------------------------------------------------------------------------
// POST /events/:eventId/media — upload a photo to an event (group media)
// ---------------------------------------------------------------------------

app.post("/events/:eventId/media", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { eventId } = request.params as { eventId: string };
  if (currentUser.isDemo) return reply.status(403).send({ error: "Media uploads are not available in demo mode.", code: "DEMO_RESTRICTED" });

  // Global gate
  if (!(await isMediaUploadGloballyEnabled())) {
    return reply.status(403).send({ error: "Media uploads are not enabled on this server.", code: "MEDIA_DISABLED" });
  }

  const access = await canAccessEvent(prisma, eventId, currentUser.id);
  const groupId = access.event.groupId;

  // Group-level gate
  const groupSettings = await getGroupMediaSettings(groupId);
  if (!groupSettings?.mediaUploadEnabled) {
    return reply.status(403).send({ error: "Media uploads are disabled for this group.", code: "GROUP_MEDIA_DISABLED" });
  }
  if (!groupSettings.mediaUploadNonAdminEnabled && !access.isAdmin) {
    return reply.status(403).send({ error: "Only group admins can upload media in this group.", code: "ADMIN_ONLY_UPLOAD" });
  }

  // Global 20 GB hard cap
  const globalUsed = await getGlobalMediaUsedBytes();
  if (globalUsed >= MEDIA_GLOBAL_MAX_BYTES) {
    return reply.status(507).send({ error: "Server storage limit reached. Contact an administrator.", code: "GLOBAL_STORAGE_FULL" });
  }

  // Group storage cap
  const groupLimitBytes = Number(groupSettings.mediaStorageLimitBytes);
  const groupUsed = await getGroupMediaUsedBytes(groupId);
  if (groupUsed >= groupLimitBytes) {
    return reply.status(507).send({ error: `This group's storage limit of ${formatBytes(groupLimitBytes)} has been reached.`, code: "GROUP_STORAGE_FULL" });
  }

  // Each part has to be read before the next one arrives, so the file is read inside the loop
  let photo: Buffer | undefined;
  let caption: string | undefined;
  let originalFilename: string | undefined;
  let saved;
  try {
    for await (const part of request.parts()) {
      if (part.type === "file") {
        originalFilename = part.filename;
        photo = await readUpload(part.file);
      } else if (part.fieldname === "caption") {
        caption = String(part.value ?? "").trim().slice(0, 280) || undefined;
      }
    }
    if (!photo) return reply.status(400).send({ error: "No file uploaded", code: "NO_FILE" });
    saved = await savePhoto(photo, `media/${eventId}`);
  } catch (err) {
    return sendUploadError(reply, err);
  }

  if (groupUsed + saved.sizeBytes > groupLimitBytes) {
    deleteUploadedFile(saved.urlPath, saved.thumbPath);
    return reply.status(507).send({ error: `This group's storage limit of ${formatBytes(groupLimitBytes)} has been reached.`, code: "GROUP_STORAGE_FULL" });
  }

  const mediaAsset = await prisma.mediaAsset.create({
    data: {
      eventId,
      uploaderId: currentUser.id,
      url: publicUploadUrl(saved.urlPath),
      thumbUrl: publicUploadUrl(saved.thumbPath),
      filename: originalFilename || "photo",
      sizeBytes: saved.sizeBytes,
      mimeType: saved.mimeType,
      width: saved.width,
      height: saved.height,
      exifData: saved.exifData !== null ? (saved.exifData as object) : undefined,
      caption,
    },
  });
  await forgetCachedEvent(eventId, groupId);

  return reply.status(201).send({ mediaAsset });
});

// POST /media/upload-url — legacy endpoint, now returns 410
app.post("/media/upload-url", async (_request, reply) => {
  return reply.status(410).send({ error: "This endpoint has been replaced. Use POST /events/:eventId/media with multipart/form-data.", code: "GONE" });
});

// POST /media/complete — legacy endpoint, now returns 410
app.post("/media/complete", async (_request, reply) => {
  return reply.status(410).send({ error: "This endpoint has been replaced. Use POST /events/:eventId/media with multipart/form-data.", code: "GONE" });
});

// GET /media/proxy/* — legacy proxy route, now returns 410
app.get("/media/proxy/*", async (_request, reply) => {
  return reply.status(410).send({ error: "Media is now served directly. Use /uploads/* paths.", code: "GONE" });
});

// ---------------------------------------------------------------------------
// GET /events/:id/media — list media for an event
// ---------------------------------------------------------------------------

app.get("/events/:id/media", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const params = await validateRequest(updateEventParamsSchema, request.params);
  const query = await validateRequest(mediaListQuerySchema, request.query);

  const access = await canAccessEvent(prisma, params.id, currentUser.id);

  const media = await prisma.mediaAsset.findMany({
    where: { eventId: params.id },
    include: {
      uploader: { select: { id: true, name: true, avatarUrl: true } },
      likes: { select: { userId: true } },
    },
    orderBy: { createdAt: "desc" },
    take: query.limit,
  });

  const groupSettings = await getGroupMediaSettings(access.event.groupId);
  const groupLimitBytes = Number(groupSettings?.mediaStorageLimitBytes ?? MEDIA_GROUP_DEFAULT_LIMIT_BYTES);
  const groupUsedBytes = await getGroupMediaUsedBytes(access.event.groupId);
  const globalEnabled = await isMediaUploadGloballyEnabled();
  const canUpload =
    globalEnabled &&
    (groupSettings?.mediaUploadEnabled ?? false) &&
    (groupSettings?.mediaUploadNonAdminEnabled || access.isAdmin);

  return reply.send({
    eventId: params.id,
    media: media.map((m) => ({
      ...m,
      likeCount: m.likes.length,
      likedByMe: m.likes.some((l) => l.userId === currentUser.id),
      likes: undefined,
    })),
    mediaUpload: {
      enabled: globalEnabled && (groupSettings?.mediaUploadEnabled ?? false),
      canUpload,
      usedBytes: groupUsedBytes,
      limitBytes: groupLimitBytes,
    },
  });
});

// ---------------------------------------------------------------------------
// DELETE /media/:assetId — delete own upload (or admin of the group)
// ---------------------------------------------------------------------------

app.delete("/media/:assetId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { assetId } = request.params as { assetId: string };

  const asset = await prisma.mediaAsset.findUnique({
    where: { id: assetId },
    include: { event: { select: { groupId: true } } },
  });
  if (!asset) return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });

  const membership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: currentUser.id, groupId: asset.event.groupId } },
  });
  const isAdmin = ["owner", "admin"].includes(membership?.role ?? "");

  if (asset.uploaderId !== currentUser.id && !isAdmin) {
    return reply.status(403).send({ error: "Not authorized to delete this asset", code: "FORBIDDEN" });
  }

  deleteUploadedFile(asset.url, asset.thumbUrl);
  await prisma.mediaAsset.delete({ where: { id: assetId } });
  return reply.send({ success: true });
});

// ---------------------------------------------------------------------------
// PATCH /media/:assetId/caption — update caption (uploader or group admin)
// ---------------------------------------------------------------------------

app.patch("/media/:assetId/caption", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { assetId } = request.params as { assetId: string };
  const body = z.object({ caption: z.string().max(280).nullable() }).parse(request.body);

  const asset = await prisma.mediaAsset.findUnique({
    where: { id: assetId },
    include: { event: { select: { groupId: true } } },
  });
  if (!asset) return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });

  const membership = await prisma.membership.findUnique({
    where: { userId_groupId: { userId: currentUser.id, groupId: asset.event.groupId } },
  });
  const isAdmin = ["owner", "admin"].includes(membership?.role ?? "");
  if (asset.uploaderId !== currentUser.id && !isAdmin) {
    return reply.status(403).send({ error: "Not authorized", code: "FORBIDDEN" });
  }

  const updated = await prisma.mediaAsset.update({
    where: { id: assetId },
    data: { caption: body.caption ?? null },
    select: { id: true, caption: true },
  });
  return reply.send(updated); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
});

// ---------------------------------------------------------------------------
// POST /media/:assetId/like — toggle like on a media asset
// ---------------------------------------------------------------------------

app.post("/media/:assetId/like", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { assetId } = request.params as { assetId: string };

  const asset = await prisma.mediaAsset.findUnique({
    where: { id: assetId },
    select: { id: true, eventId: true },
  });
  if (!asset) {
    return reply.status(404).send({ error: "Media asset not found", code: "NOT_FOUND" });
  }

  await canAccessEvent(prisma, asset.eventId, currentUser.id);

  const existing = await prisma.mediaAssetLike.findUnique({
    where: { assetId_userId: { assetId, userId: currentUser.id } },
  });

  if (existing) {
    await prisma.mediaAssetLike.delete({ where: { id: existing.id } });
    return reply.send({ liked: false });
  } else {
    await prisma.mediaAssetLike.create({ data: { assetId, userId: currentUser.id } });
    return reply.send({ liked: true });
  }
});

// ---------------------------------------------------------------------------
// GET /groups/:groupId/media — list ALL media in a group (admin subpage)
// ---------------------------------------------------------------------------

app.get("/groups/:groupId/media", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };

  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const query = await validateRequest(mediaListQuerySchema, request.query);

  const [media, groupSettings] = await Promise.all([
    prisma.mediaAsset.findMany({
      where: { event: { groupId } },
      include: {
        uploader: { select: { id: true, name: true, avatarUrl: true } },
        event: { select: { id: true, title: true } },
      },
      orderBy: { createdAt: "desc" },
      take: query.limit,
    }),
    getGroupMediaSettings(groupId),
  ]);

  const usedBytes = media.reduce((sum, m) => sum + m.sizeBytes, 0);
  const limitBytes = Number(groupSettings?.mediaStorageLimitBytes ?? MEDIA_GROUP_DEFAULT_LIMIT_BYTES);

  return reply.send({
    media,
    settings: {
      enabled: groupSettings?.mediaUploadEnabled ?? false,
      nonAdminEnabled: groupSettings?.mediaUploadNonAdminEnabled ?? true,
      storageLimitBytes: limitBytes,
      usedBytes,
    },
  });
});

// ---------------------------------------------------------------------------
// DELETE /groups/:groupId/media/:assetId — admin deletes any group media
// ---------------------------------------------------------------------------

app.delete("/groups/:groupId/media/:assetId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, assetId } = request.params as { groupId: string; assetId: string };

  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const asset = await prisma.mediaAsset.findUnique({
    where: { id: assetId },
    include: { event: { select: { groupId: true } } },
  });
  if (!asset) return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
  if (asset.event.groupId !== groupId) {
    return reply.status(403).send({ error: "Asset does not belong to this group", code: "FORBIDDEN" });
  }

  deleteUploadedFile(asset.url, asset.thumbUrl);
  await prisma.mediaAsset.delete({ where: { id: assetId } });
  return reply.send({ success: true });
});

// ---------------------------------------------------------------------------
// PATCH /groups/:groupId/media-settings — admin updates group media settings
// ---------------------------------------------------------------------------

const groupMediaSettingsBodySchema = z.object({
  mediaUploadEnabled: z.boolean().optional(),
  mediaStorageLimitBytes: z.number().int().min(1024 * 1024).max(MEDIA_GROUP_MAX_LIMIT_BYTES).optional(),
  mediaUploadNonAdminEnabled: z.boolean().optional(),
  unlockCode: z.string().optional(),
});

app.patch("/groups/:groupId/media-settings", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };
  const body = await validateRequest(groupMediaSettingsBodySchema, request.body);

  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const currentSettings = await getGroupMediaSettings(groupId);

  // Enabling media uploads requires the global unlock code if one is set
  if (body.mediaUploadEnabled === true && !currentSettings?.mediaUploadEnabled) {
    const requiredCode = await redis.get("admin:media_upload_code");
    if (requiredCode) {
      if (!body.unlockCode || body.unlockCode.trim().toUpperCase() !== requiredCode.toUpperCase()) {
        return reply.status(403).send({ error: "Invalid media upload unlock code.", code: "INVALID_MEDIA_CODE" });
      }
    }
  }

  const updates: Record<string, unknown> = {};
  if (body.mediaUploadEnabled !== undefined) updates.mediaUploadEnabled = body.mediaUploadEnabled;
  if (body.mediaStorageLimitBytes !== undefined) updates.mediaStorageLimitBytes = body.mediaStorageLimitBytes;
  if (body.mediaUploadNonAdminEnabled !== undefined) updates.mediaUploadNonAdminEnabled = body.mediaUploadNonAdminEnabled;

  const updated = await prisma.group.update({
    where: { id: groupId },
    data: updates,
    select: {
      mediaUploadEnabled: true,
      mediaStorageLimitBytes: true,
      mediaUploadNonAdminEnabled: true,
    },
  });

  return reply.send({
    mediaUploadEnabled: updated.mediaUploadEnabled,
    mediaStorageLimitBytes: Number(updated.mediaStorageLimitBytes),
    mediaUploadNonAdminEnabled: updated.mediaUploadNonAdminEnabled,
  });
});
