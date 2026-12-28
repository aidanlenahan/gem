import { createHash, randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";

const scryptAsync = promisify(scrypt);

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derivedKey = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derivedKey.toString("hex")}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [salt, storedKey] = hash.split(":");
  const derivedKey = (await scryptAsync(password, salt, 64)) as Buffer;
  const storedBuf = Buffer.from(storedKey, "hex");
  return derivedKey.length === storedBuf.length && timingSafeEqual(derivedKey, storedBuf);
}

// P2 security: Hash OTP codes with SHA-256 before storing in Redis.
// Mitigates Redis compromise: all active OTPs cannot be bulk-harvested.
export function hashOtp(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function verifyOtp(code: string, storedHash: string): boolean {
  try {
    return timingSafeEqual(Buffer.from(hashOtp(code)), Buffer.from(storedHash));
  } catch {
    return false;
  }
}

export function generateOtpCode(): string {
  // Cryptographically random 6-digit code
  const buf = randomBytes(3);
  const num = ((buf[0] << 16) | (buf[1] << 8) | buf[2]) % 1_000_000;
  return num.toString().padStart(6, "0");
}
