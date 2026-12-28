/**
 * One-off: gives photos from before thumbnails a small version, and re-encodes
 * them so the files no longer carry location data. Safe to run again.
 *
 *   npx tsx src/scripts/reprocess_photos.ts          # show what would change
 *   npx tsx src/scripts/reprocess_photos.ts --apply
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient } from "../generated/prisma/index.js";
import { deleteUploadedFile, readStoredFile, savePhoto } from "../lib/upload.js";

const apply = process.argv.includes("--apply");
const prisma = new PrismaClient({ adapter: new PrismaPg(new Pool({ connectionString: process.env.DATABASE_URL })) });

const photos = await prisma.mediaAsset.findMany({ where: { thumbUrl: null }, orderBy: { createdAt: "asc" } });
let done = 0;
let missing = 0;
for (const photo of photos) {
  const file = await readStoredFile(photo.url);
  if (!file) {
    missing += 1;
    continue;
  }
  if (apply) {
    const base = /^https?:\/\/[^/]+/.exec(photo.url)?.[0] ?? "";
    const saved = await savePhoto(file, `media/${photo.eventId}`);
    await prisma.mediaAsset.update({
      where: { id: photo.id },
      data: {
        url: `${base}${saved.urlPath}`,
        thumbUrl: `${base}${saved.thumbPath}`,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        width: saved.width,
        height: saved.height,
      },
    });
    deleteUploadedFile(photo.url);
  }
  done += 1;
}
console.log(`${apply ? "Updated" : "Would update"} ${done} photos; ${missing} files not found.`);
await prisma.$disconnect();
