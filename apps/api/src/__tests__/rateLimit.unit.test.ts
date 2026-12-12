import { describe, expect, it } from "vitest";
import type { FastifyRequest } from "fastify";
import { rateLimitKey, rateLimitMax, RATE_LIMIT_ANON_MAX, RATE_LIMIT_USER_MAX } from "../lib/rateLimit.js";

function req(ip: string, verify: () => Promise<unknown>, user?: unknown) {
  const r = { ip, user: undefined as unknown, jwtVerify: async () => { await verify(); r.user = user; } };
  return r as unknown as FastifyRequest;
}

describe("rate limit keys", () => {
  it("counts a signed-in user by account, not by IP", async () => {
    // Friends at the same event share one Wi-Fi IP; each gets their own allowance.
    const a = await rateLimitKey(req("203.0.113.9", async () => {}, { sub: "user-a" }));
    const b = await rateLimitKey(req("203.0.113.9", async () => {}, { sub: "user-b" }));
    expect(a).toBe("user:user-a");
    expect(b).toBe("user:user-b");
  });

  it("falls back to the IP when the token is missing, expired or forged", async () => {
    const key = await rateLimitKey(req("198.51.100.7", async () => { throw new Error("bad signature"); }, { sub: "forged" }));
    expect(key).toBe("ip:198.51.100.7");
  });

  it("gives signed-in users a higher limit than anonymous traffic", () => {
    expect(RATE_LIMIT_USER_MAX).toBeGreaterThan(RATE_LIMIT_ANON_MAX);
    expect(rateLimitMax({} as FastifyRequest, "user:u1")).toBe(RATE_LIMIT_USER_MAX);
    expect(rateLimitMax({} as FastifyRequest, "ip:198.51.100.7")).toBe(RATE_LIMIT_ANON_MAX);
  });
});
