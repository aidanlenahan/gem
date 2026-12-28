import type { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../clients.js";
import { ADMIN_EMAILS } from "../config.js";
import { PrismaClient } from "../generated/prisma/index.js";
import { requireAuth } from "./auth.js";

// ============================================================================
// Admin Developer Panel Routes
// ============================================================================

// ADMIN_EMAILS and ADMIN_ALLOWED_IPS are defined at module level above

// P3: Optional IP allowlist for admin routes. Set ADMIN_ALLOWED_IPS as a comma-separated
// list of IPs to restrict admin access beyond email-gating.
const ADMIN_ALLOWED_IPS = (process.env.ADMIN_ALLOWED_IPS ?? "")
  .split(",")
  .map((ip) => ip.trim())
  .filter(Boolean);

export async function requireAdminEmail(request: FastifyRequest, reply: FastifyReply, prisma: PrismaClient) {
  const currentUser = await requireAuth(request, reply, prisma);
  if (!ADMIN_EMAILS.includes(currentUser.email.toLowerCase())) {
    reply.status(403).send({ error: "Access denied. Developer panel is restricted.", code: "FORBIDDEN" });
    throw new Error("FORBIDDEN");
  }
  if (ADMIN_ALLOWED_IPS.length > 0 && !ADMIN_ALLOWED_IPS.includes(request.ip)) {
    reply.status(403).send({ error: "Access denied.", code: "IP_FORBIDDEN" });
    throw new Error("IP_FORBIDDEN");
  }
  return currentUser;
}
