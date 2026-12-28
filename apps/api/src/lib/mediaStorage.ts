import type { FastifyReply } from "fastify";
import { prisma, redis } from "../clients.js";
import { formatBytes, UPLOAD_MAX_BYTES } from "./upload.js";

// ============================================================================
// Media Routes — local file storage
// ============================================================================

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export async function isMediaUploadGloballyEnabled(): Promise<boolean> {
  const val = await redis.get("admin:media_upload_enabled");
  return val === "true";
}

export async function getGroupMediaSettings(groupId: string) {
  return prisma.group.findUnique({
    where: { id: groupId },
    select: {
      mediaUploadEnabled: true,
      mediaStorageLimitBytes: true,
      mediaUploadNonAdminEnabled: true,
    },
  });
}

export async function getGroupMediaUsedBytes(groupId: string): Promise<number> {
  const result = await prisma.mediaAsset.aggregate({
    where: { event: { groupId } },
    _sum: { sizeBytes: true },
  });
  return result._sum.sizeBytes ?? 0;
}

export async function getGlobalMediaUsedBytes(): Promise<number> {
  const result = await prisma.mediaAsset.aggregate({ _sum: { sizeBytes: true } });
  return result._sum.sizeBytes ?? 0;
}

// ---------------------------------------------------------------------------
// POST /users/me/avatar — upload profile photo (replaces presigned URL flow)
// Overwrites the previous avatar file for the user.
// ---------------------------------------------------------------------------

/** Turns a rejected photo into an answer for the user; anything else is a real error. */
export function sendUploadError(reply: FastifyReply, err: unknown) {
  const code = (err as { code?: string }).code;
  if (code === "FILE_TOO_LARGE" || code === "FST_REQ_FILE_TOO_LARGE") {
    return reply.status(413).send({ error: `Photo must be under ${formatBytes(UPLOAD_MAX_BYTES)}`, code: "FILE_TOO_LARGE" });
  }
  if (code === "INVALID_IMAGE") {
    return reply.status(415).send({ error: "Only JPEG, PNG, or WebP images are allowed.", code: "INVALID_IMAGE" });
  }
  throw err;
}

export const publicUploadUrl = (path: string) =>
  `${(process.env.API_BASE_URL || process.env.PUBLIC_BASE_URL || "").replace(/\/$/, "")}${path}`;
