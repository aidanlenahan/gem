import { createHash, randomBytes } from "crypto";
import type { FastifyReply } from "fastify";
import { prisma, redis } from "../clients.js";
import { jwtExpiresIn } from "../config.js";
import { disconnectUser } from "./chat.js";
import { chatIo } from "./live.js";

// Derive cookie maxAge from jwtExpiresIn (e.g. "100d" → 8640000 seconds).
// Falls back to 7 days if the format is unrecognised.
function jwtExpiresInToSeconds(s: string): number {
  const match = s.match(/^(\d+)(s|m|h|d)$/);
  if (!match) return 7 * 24 * 3600;
  const n = parseInt(match[1], 10);
  const multipliers: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
  return n * (multipliers[match[2]] ?? 86400);
}

const cookieMaxAge = jwtExpiresInToSeconds(jwtExpiresIn);

function setAuthCookie(reply: FastifyReply, token: string) {
  reply.setCookie("gem_token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: cookieMaxAge,
  });
}

export function clearAuthCookie(reply: FastifyReply) {
  reply.clearCookie("gem_token", { path: "/" });
}

const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

// An old refresh token keeps working this long after it's swapped, so requests
// sent at the same moment (or a reply lost on a bad connection) don't log you out.
export const REFRESH_GRACE_SECONDS = 30;
const REFRESH_COOKIE_PATH = "/auth";
const LEGACY_REFRESH_COOKIE_PATH = "/auth/refresh";

export const refreshKey = (rawToken: string) =>
  `refresh:${createHash("sha256").update(rawToken).digest("hex")}`;

/** Signs the user in on this device: sets the access and refresh cookies. */
export async function startSession(reply: FastifyReply, userId: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, tokenVersion: true },
  });
  const token = await reply.jwtSign(
    { sub: userId, email: user.email, ver: user.tokenVersion },
    { expiresIn: jwtExpiresIn }
  );
  setAuthCookie(reply, token);

  const rawToken = randomBytes(32).toString("hex");
  await redis.set(
    refreshKey(rawToken),
    JSON.stringify({ userId, ver: user.tokenVersion }),
    "EX",
    REFRESH_TOKEN_TTL_SECONDS
  );
  // The cookie used to live on a narrower path, which would win over this one.
  reply.clearCookie("refresh_token", { path: LEGACY_REFRESH_COOKIE_PATH });
  reply.setCookie("refresh_token", rawToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TOKEN_TTL_SECONDS,
  });
}

/** Ends every session a user has, on all devices. */
export async function endAllSessions(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } });
  disconnectUser(chatIo, userId);
}

export function clearRefreshCookie(reply: FastifyReply) {
  reply.clearCookie("refresh_token", { path: REFRESH_COOKIE_PATH });
  reply.clearCookie("refresh_token", { path: LEGACY_REFRESH_COOKIE_PATH });
}
