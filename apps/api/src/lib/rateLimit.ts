import type { FastifyRequest } from "fastify";

/**
 * Global API rate limit, per minute.
 *
 * Signed-in requests are counted per account: one group page makes ~12 calls,
 * and friends at the same event often share one Wi-Fi IP. Everything else is
 * counted per IP. The account comes from a verified token only, so a forged
 * token can't buy a fresh allowance.
 */
export const RATE_LIMIT_ANON_MAX = 120;
export const RATE_LIMIT_USER_MAX = 600;

export async function rateLimitKey(request: FastifyRequest): Promise<string> {
  try {
    await request.jwtVerify();
    const sub = (request.user as { sub?: unknown } | undefined)?.sub;
    if (typeof sub === "string" && sub) return `user:${sub}`;
  } catch {
    // no token, expired or invalid: fall through to the IP
  }
  return `ip:${request.ip}`;
}

export function rateLimitMax(_request: FastifyRequest, key: string): number {
  return key.startsWith("user:") ? RATE_LIMIT_USER_MAX : RATE_LIMIT_ANON_MAX;
}
