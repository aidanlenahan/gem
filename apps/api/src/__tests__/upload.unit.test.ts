import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "gem-upload-"));
let upload: typeof import("../lib/upload.js");

beforeAll(async () => {
  vi.stubEnv("UPLOAD_DIR", dir);
  upload = await import("../lib/upload.js");
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const image = (size: number) => sharp({ create: { width: size, height: size, channels: 3, background: "#369" } });
const gps = { IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 44/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "74/1 1/1 0/1" } };

describe("profile photos", () => {
  it("spots older files that still carry location data", async () => {
    expect(await upload.isCleanAvatar(await image(800).jpeg().withExif(gps).toBuffer())).toBe(false);
    expect(await upload.isCleanAvatar(await image(512).webp().withExif(gps).toBuffer())).toBe(false);
  });

  it("saves them without it", async () => {
    const original = await image(800).jpeg().withExif(gps).toBuffer();
    expect((await sharp(original).metadata()).exif).toBeDefined();

    const saved = readFileSync(upload.uploadedFilePath(await upload.saveAvatar(original))!);
    expect((await sharp(saved).metadata()).exif).toBeUndefined();
    expect(await upload.isCleanAvatar(saved)).toBe(true);
  });
});
