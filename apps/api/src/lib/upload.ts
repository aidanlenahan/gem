import { existsSync, rmSync, unlinkSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import { randomUUID } from "crypto";
import { join, resolve } from "path";
import type { Readable } from "stream";
import exifr from "exifr";
import sharp from "sharp";

// ============================================================================
// Constants
// ============================================================================

export const UPLOAD_DIR = process.env.UPLOAD_DIR || "/var/www/gem/uploads";
export const MEDIA_GLOBAL_MAX_BYTES = 20 * 1024 * 1024 * 1024; // 20 GB hard cap
export const UPLOAD_MAX_BYTES = 20 * 1024 * 1024; // largest photo accepted, before it's shrunk
export const MEDIA_GROUP_DEFAULT_LIMIT_BYTES = 100 * 1024 * 1024; // 100 MB default per group
export const MEDIA_GROUP_MAX_LIMIT_BYTES = 1 * 1024 * 1024 * 1024; // 1 GB max per group

const PHOTO_MAX_EDGE = 2560;
const THUMB_MAX_EDGE = 480;
const AVATAR_EDGE = 512;
// A small file can unpack into a huge bitmap; 100 MP covers every phone camera
const MAX_PIXELS = 100_000_000;

// ============================================================================
// File signature (magic byte) validation
// Checks actual binary content, not the claimed MIME type or extension.
// ============================================================================

export function detectMimeFromSignature(buf: Buffer): string | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return "image/jpeg";

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
    buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A
  ) return "image/png";

  // WebP: RIFF????WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return "image/webp";

  return null;
}

const uploadError = (code: "FILE_TOO_LARGE" | "INVALID_IMAGE") => Object.assign(new Error(code), { code });

/** Reads an upload into memory, refusing anything over the limit or that isn't a photo. */
export async function readUpload(stream: Readable & { truncated?: boolean }): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += (chunk as Buffer).length;
    // Keep draining after the limit so the request can still be answered
    if (size <= UPLOAD_MAX_BYTES) chunks.push(chunk as Buffer);
  }
  if (stream.truncated || size > UPLOAD_MAX_BYTES) throw uploadError("FILE_TOO_LARGE");
  const buf = Buffer.concat(chunks);
  if (!detectMimeFromSignature(buf)) throw uploadError("INVALID_IMAGE");
  return buf;
}

// ============================================================================
// Saving. Photos are always re-encoded, which drops all metadata, including
// where they were taken.
// ============================================================================

const open = (buf: Buffer) => sharp(buf, { limitInputPixels: MAX_PIXELS }).rotate();

async function encode<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch {
    throw uploadError("INVALID_IMAGE");
  }
}

async function store(subdir: string, name: string, data: Buffer): Promise<string> {
  const dir = join(UPLOAD_DIR, subdir);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), data);
  return `/uploads/${subdir}/${name}`;
}

export type SavedPhoto = {
  urlPath: string; // e.g. /uploads/media/<eventId>/<file>
  thumbPath: string;
  mimeType: string;
  sizeBytes: number; // photo and thumbnail together
  width: number;
  height: number;
  exifData: Record<string, unknown> | null;
};

export async function savePhoto(buf: Buffer, subdir: string): Promise<SavedPhoto> {
  const isJpeg = detectMimeFromSignature(buf) === "image/jpeg";
  const { photo, thumb } = await encode(async () => {
    const resized = open(buf).resize(PHOTO_MAX_EDGE, PHOTO_MAX_EDGE, { fit: "inside", withoutEnlargement: true });
    const photo = await (isJpeg ? resized.jpeg({ quality: 84, mozjpeg: true }) : resized.webp({ quality: 86 }))
      .toBuffer({ resolveWithObject: true });
    const thumb = await open(buf)
      .resize(THUMB_MAX_EDGE, THUMB_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 74 })
      .toBuffer();
    return { photo, thumb };
  });

  const id = randomUUID();
  const urlPath = await store(subdir, `${id}.${isJpeg ? "jpg" : "webp"}`, photo.data);
  const thumbPath = await store(subdir, `${id}.thumb.webp`, thumb);
  return {
    urlPath,
    thumbPath,
    mimeType: isJpeg ? "image/jpeg" : "image/webp",
    sizeBytes: photo.data.length + thumb.length,
    width: photo.info.width,
    height: photo.info.height,
    exifData: await readCameraInfo(buf),
  };
}

export async function saveAvatar(buf: Buffer): Promise<string> {
  const avatar = await encode(() =>
    open(buf).resize(AVATAR_EDGE, AVATAR_EDGE, { fit: "cover" }).webp({ quality: 82 }).toBuffer()
  );
  return store("avatars", `${randomUUID()}.webp`, avatar);
}

/** True for files made by saveAvatar; older profile photos were stored exactly as uploaded. */
export async function isCleanAvatar(buf: Buffer): Promise<boolean> {
  const info = await encode(() => sharp(buf, { limitInputPixels: MAX_PIXELS }).metadata());
  return info.format === "webp" && info.width === AVATAR_EDGE && info.height === AVATAR_EDGE && !info.exif && !info.xmp;
}

// Shown in the photo viewer. Location and owner names are left out on purpose.
const CAMERA_TAGS = [
  "DateTimeOriginal", "CreateDate", "Make", "Model", "LensModel",
  "FocalLength", "FNumber", "ExposureTime", "ISO", "ISOSpeedRatings", "Flash", "WhiteBalance",
];

export async function readCameraInfo(buf: Buffer): Promise<Record<string, unknown> | null> {
  try {
    const raw = await exifr.parse(buf, { tiff: true, exif: true, gps: false, icc: false, iptc: false, pick: CAMERA_TAGS });
    if (!raw || typeof raw !== "object") return null;
    const info: Record<string, unknown> = {};
    for (const key of CAMERA_TAGS) {
      const value = (raw as Record<string, unknown>)[key];
      if (value === undefined || value === null) continue;
      info[key] = value instanceof Date ? value.toISOString() : typeof value === "object" ? String(value) : value;
    }
    return Object.keys(info).length > 0 ? info : null;
  } catch {
    return null; // no EXIF is normal
  }
}

// ============================================================================
// Deleting (best-effort)
// ============================================================================

/** Path on disk for a stored URL, or null if it points outside the uploads folder. */
export function uploadedFilePath(url: string): string | null {
  // Stored URLs may be absolute (https://api.example/uploads/...) or just the path
  const path = url.replace(/^https?:\/\/[^/]+/, "");
  if (!path.startsWith("/uploads/")) return null;
  const absPath = resolve(join(UPLOAD_DIR, path.slice("/uploads/".length)));
  return absPath.startsWith(resolve(UPLOAD_DIR) + "/") ? absPath : null;
}

export function deleteUploadedFile(...urls: Array<string | null>): void {
  for (const url of urls) {
    const absPath = url && uploadedFilePath(url);
    try {
      if (absPath && existsSync(absPath)) unlinkSync(absPath);
    } catch {
      // best-effort
    }
  }
}

/** Removes every photo file of a deleted event. */
export function deleteEventFiles(eventId: string): void {
  if (!/^[\w-]+$/.test(eventId)) return;
  try {
    rmSync(join(UPLOAD_DIR, "media", eventId), { recursive: true, force: true });
  } catch {
    // best-effort
  }
}

export const readStoredFile = (url: string): Promise<Buffer> | null => {
  const absPath = uploadedFilePath(url);
  return absPath && existsSync(absPath) ? readFile(absPath) : null;
};

// ============================================================================
// Format helpers
// ============================================================================

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
