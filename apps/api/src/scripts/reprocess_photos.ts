/**
 * One-off: gives photos from before thumbnails a small version, and re-encodes
 * them and older profile photos so the files no longer carry location data.
 * Safe to run again.
 *
 *   npx tsx src/scripts/reprocess_photos.ts          # show what would change
 *   npx tsx src/scripts/reprocess_photos.ts --apply
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient } from "../generated/prisma/index.js";
import { deleteUploadedFile, isCleanAvatar, readStoredFile, saveAvatar, savePhoto } from "../lib/upload.js";

const apply = process.argv.includes("--apply");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const originOf = (url: string) => /^https?:\/\/[^/]+/.exec(url)?.[0] ?? "";

/** Runs `convert` on each stored file. It returns false when there is nothing to do. */
async function run<T extends { id: string }>(
  label: string,
  rows: T[],
  urlOf: (row: T) => string,
  convert: (row: T, file: Buffer) => Promise<boolean>,
) {
  let done = 0;
  let missing = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const file = await readStoredFile(urlOf(row));
      if (!file) missing += 1;
      else if (await convert(row, file)) done += 1;
    } catch (err) {
      // One bad file shouldn't stop the rest
      failed += 1;
      console.error(`Could not convert ${urlOf(row)} (id ${row.id}): ${(err as Error).message}`);
    }
  }
  if (failed > 0) process.exitCode = 1;
  console.log(`${label}: ${apply ? "updated" : "would update"} ${done}, ${missing} files not found, ${failed} failed.`);
}

const photos = await prisma.mediaAsset.findMany({ where: { thumbUrl: null }, orderBy: { createdAt: "asc" } });
await run("Event photos", photos, (photo) => photo.url, async (photo, file) => {
  if (!apply) return true;
  const base = originOf(photo.url);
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
  return true;
});

const users = await prisma.user.findMany({
  where: { avatarUrl: { contains: "/uploads/avatars/" } },
  select: { id: true, avatarUrl: true },
  orderBy: { createdAt: "asc" },
});
await run("Profile photos", users, (user) => user.avatarUrl!, async (user, file) => {
  if (await isCleanAvatar(file)) return false;
  if (!apply) return true;
  const oldUrl = user.avatarUrl!;
  const newUrl = `${originOf(oldUrl)}${await saveAvatar(file)}`;
  // Skip if they picked a new photo in the meantime
  const { count } = await prisma.user.updateMany({ where: { id: user.id, avatarUrl: oldUrl }, data: { avatarUrl: newUrl } });
  deleteUploadedFile(count > 0 ? oldUrl : newUrl);
  return count > 0;
});

await prisma.$disconnect();
await pool.end();
