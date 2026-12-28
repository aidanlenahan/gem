import { z } from "zod";
import { app } from "../app.js";
import { prisma } from "../clients.js";
import { AppError } from "../lib/errors.js";
import { validateRequest } from "../lib/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { isAdminRole, requireGroupMembership, requireRole, visibleEventWhere } from "../middleware/authorization.js";

// ---------------------------------------------------------------------------
// GET /groups/:groupId/photos — all group photos, visible to all members.
// Sorted newest-first. Used by the Media tab on GroupPage and the gallery page.
// Supports cursor pagination: pass ?cursor=<lastId> to get the next page.
// ---------------------------------------------------------------------------

const photosQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
});

app.get("/groups/:groupId/photos", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };

  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);

  const query = await validateRequest(photosQuerySchema, request.query);

  const media = await prisma.mediaAsset.findMany({
    where: { event: { groupId, ...visibleEventWhere(currentUser.id, isAdminRole(membership.role)) } },
    include: {
      uploader: { select: { id: true, name: true, avatarUrl: true } },
      event: { select: { id: true, title: true } },
    },
    orderBy: { createdAt: "desc" },
    take: query.limit,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const nextCursor = media.length === query.limit ? (media.at(-1)?.id ?? null) : null;

  return reply.send({ media, nextCursor });
});

// ============================================================================
// Media Albums
// ============================================================================

async function requireAlbum(groupId: string, albumId: string) {
  const album = await prisma.mediaAlbum.findFirst({ where: { id: albumId, groupId }, select: { id: true } });
  if (!album) throw new AppError(404, "Album not found", "NOT_FOUND");
}

// GET /groups/:groupId/albums — list albums with cover, count
app.get("/groups/:groupId/albums", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };
  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  const visible = { event: { groupId, ...visibleEventWhere(currentUser.id, isAdminRole(membership.role)) } };

  const albums = await prisma.mediaAlbum.findMany({
    where: { groupId },
    orderBy: { createdAt: "desc" },
    include: {
      coverAsset: { select: { id: true, url: true, thumbUrl: true } },
      _count: { select: { assets: { where: { asset: visible } } } },
    },
  });
  const coverIds = albums.flatMap((a) => (a.coverAssetId ? [a.coverAssetId] : []));
  const shownCovers = new Set(
    (await prisma.mediaAsset.findMany({ where: { id: { in: coverIds }, ...visible }, select: { id: true } })).map((c) => c.id)
  );
  return reply.send({
    albums: albums.map((a) => ({
      ...a,
      coverAsset: a.coverAssetId && shownCovers.has(a.coverAssetId) ? a.coverAsset : null,
      photoCount: a._count.assets,
      _count: undefined,
    })),
  });
});

// POST /groups/:groupId/albums — admin creates album
app.post("/groups/:groupId/albums", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId } = request.params as { groupId: string };
  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);

  const body = z.object({ name: z.string().min(1).max(80), description: z.string().max(280).optional() }).parse(request.body);

  const album = await prisma.mediaAlbum.create({
    data: { groupId, name: body.name, description: body.description, createdById: currentUser.id },
  });
  return reply.status(201).send({ album });
});

// PATCH /groups/:groupId/albums/:albumId — admin updates album
app.patch("/groups/:groupId/albums/:albumId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, albumId } = request.params as { groupId: string; albumId: string };
  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);
  await requireAlbum(groupId, albumId);

  const body = z.object({
    name: z.string().min(1).max(80).optional(),
    description: z.string().max(280).nullable().optional(),
    coverAssetId: z.string().nullable().optional(),
  }).parse(request.body);

  if (body.coverAssetId) {
    const cover = await prisma.mediaAsset.findFirst({ where: { id: body.coverAssetId, event: { groupId } }, select: { id: true } });
    if (!cover) return reply.status(404).send({ error: "Asset not found in this group", code: "NOT_FOUND" });
  }

  const album = await prisma.mediaAlbum.update({
    where: { id: albumId },
    data: { name: body.name, description: body.description, coverAssetId: body.coverAssetId },
  });
  return reply.send({ album });
});

// DELETE /groups/:groupId/albums/:albumId — admin deletes album
app.delete("/groups/:groupId/albums/:albumId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, albumId } = request.params as { groupId: string; albumId: string };
  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);
  await requireAlbum(groupId, albumId);

  await prisma.mediaAlbum.delete({ where: { id: albumId } });
  return reply.send({ success: true });
});

// GET /groups/:groupId/albums/:albumId/photos — any member, list album photos
app.get("/groups/:groupId/albums/:albumId/photos", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, albumId } = request.params as { groupId: string; albumId: string };
  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  await requireAlbum(groupId, albumId);

  const albumAssets = await prisma.mediaAlbumAsset.findMany({
    where: {
      albumId,
      asset: { event: { groupId, ...visibleEventWhere(currentUser.id, isAdminRole(membership.role)) } },
    },
    orderBy: { addedAt: "desc" },
    include: {
      asset: {
        include: {
          uploader: { select: { id: true, name: true, avatarUrl: true } },
          event: { select: { id: true, title: true } },
        },
      },
    },
  });
  return reply.send({ media: albumAssets.map((aa) => aa.asset) });
});

// POST /groups/:groupId/albums/:albumId/assets — admin adds photo to album
app.post("/groups/:groupId/albums/:albumId/assets", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, albumId } = request.params as { groupId: string; albumId: string };
  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);
  await requireAlbum(groupId, albumId);

  const { assetId } = z.object({ assetId: z.string() }).parse(request.body);

  // Verify asset belongs to this group
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, event: { groupId } } });
  if (!asset) return reply.status(404).send({ error: "Asset not found in this group", code: "NOT_FOUND" });

  await prisma.mediaAlbumAsset.upsert({
    where: { albumId_assetId: { albumId, assetId } },
    create: { albumId, assetId },
    update: {},
  });
  return reply.status(201).send({ success: true });
});

// DELETE /groups/:groupId/albums/:albumId/assets/:assetId — admin removes photo from album
app.delete("/groups/:groupId/albums/:albumId/assets/:assetId", async (request, reply) => {
  const currentUser = await requireAuth(request, reply, prisma);
  const { groupId, albumId, assetId } = request.params as { groupId: string; albumId: string; assetId: string };
  const membership = await requireGroupMembership(prisma, currentUser.id, groupId);
  requireRole(membership.role, ["owner", "admin"]);
  await requireAlbum(groupId, albumId);

  await prisma.mediaAlbumAsset.deleteMany({ where: { albumId, assetId } });
  return reply.send({ success: true });
});
