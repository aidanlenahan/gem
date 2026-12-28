import { createHash, createHmac, timingSafeEqual } from "crypto";
import type { Server as HTTPServer } from "http";
import { Server as SocketIOServer, Socket } from "socket.io";
import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import type { FastifyBaseLogger } from "fastify";
import type { Redis } from "ioredis";
import { z } from "zod";
import { AppError } from "./errors.js";
import { requireChannelAccess } from "../middleware/authorization.js";

// ---------------------------------------------------------------------------
// JWT helpers for Socket.IO (not inside Fastify request lifecycle)
// ---------------------------------------------------------------------------

function verifyHS256JWT(token: string, secret: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid token format");
  const [header, payload, signature] = parts;
  const expected = createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new Error("Invalid signature");
  const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8")) as Record<string, unknown>;
  const nowSeconds = Math.floor(Date.now() / 1000);

  if (typeof decoded.exp === "number" && nowSeconds >= decoded.exp) {
    throw new Error("Token expired");
  }

  if (typeof decoded.nbf === "number" && nowSeconds < decoded.nbf) {
    throw new Error("Token not active");
  }

  return decoded;
}

// ---------------------------------------------------------------------------
// Zod schemas for Socket.IO event payloads
// ---------------------------------------------------------------------------

const JoinChannelSchema = z.object({
  channelId: z.string().min(1),
  groupId: z.string().min(1),
}).strict();

const SendMessageSchema = z.object({
  channelId: z.string().min(1),
  content: z.string().min(1).max(2000),
  replyToId: z.string().min(1).nullable().optional(),
  clientId: z.string().min(1).max(64).optional(), // the app's own id, sent back so it can match the two
}).strict();

const ViewingSchema = z.object({
  channelId: z.string().min(1),
  visible: z.boolean(),
}).strict();

const ChannelIdSchema = z.string().min(1);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SocketUser {
  id: string;
  name: string;
  email: string;
  username: string | null;
}

interface AuthedSocket extends Socket {
  data: {
    userId: string;
    user: SocketUser;
    sessionRoom: string;
  };
}

// ---------------------------------------------------------------------------
// Redis-backed fixed-window rate limiting
//   Tier 1:  3 messages /  10 s  — burst guard
//   Tier 2: 10 messages /  30 s  — sustained chat guard
//   Tier 3: 20 messages /  60 s  — per-minute hard cap
// ---------------------------------------------------------------------------

const RATE_TIERS = [
  { windowSec: 10, limit: 3 },
  { windowSec: 30, limit: 10 },
  { windowSec: 60, limit: 20 },
] as const;

async function consumeChatQuota(
  redis: Redis,
  userId: string,
): Promise<{ limited: boolean; retryAfterSeconds: number }> {
  for (const { windowSec, limit } of RATE_TIERS) {
    // Bucket key rotates on window boundaries — good enough for fixed-window.
    const bucket = Math.floor(Date.now() / 1000 / windowSec);
    const key = `chat:rate:${userId}:${windowSec}s:${bucket}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSec);
    if (count > limit) {
      // Next bucket starts at the next window boundary.
      const windowStartSec = bucket * windowSec;
      const retryAfterSeconds = windowSec - (Math.floor(Date.now() / 1000) - windowStartSec);
      return { limited: true, retryAfterSeconds: Math.max(1, retryAfterSeconds) };
    }
  }
  return { limited: false, retryAfterSeconds: 0 };
}

// ---------------------------------------------------------------------------
// Rooms used to reach a person's open connections
// ---------------------------------------------------------------------------

const userRoom = (userId: string) => `user:${userId}`;
const sessionRoom = (token: string) =>
  `session:${createHash("sha256").update(token).digest("hex")}`;

/** Stops a user's open connections from receiving these channels. */
export function removeUserFromChannels(
  io: SocketIOServer | undefined,
  userId: string,
  channelIds: string[]
) {
  if (!io || channelIds.length === 0) return;
  const target = io.in(userRoom(userId));
  target.socketsLeave(channelIds.flatMap((id) => [`channel:${id}`, viewingRoom(id)]));
  for (const channelId of channelIds) target.emit("channel:removed", { channelId });
}

/** Closes every open connection a user has. */
export function disconnectUser(io: SocketIOServer | undefined, userId: string) {
  io?.in(userRoom(userId)).disconnectSockets(true);
}

/** Closes the connections opened with one access token. */
export function disconnectSession(io: SocketIOServer | undefined, token: string) {
  io?.in(sessionRoom(token)).disconnectSockets(true);
}

const messageInclude = {
  user: { select: { id: true, name: true, avatarUrl: true } },
  replyTo: { select: { id: true, content: true, user: { select: { id: true, name: true } } } },
  reactions: { select: { userId: true, emoji: true } },
} satisfies Prisma.MessageInclude;

/** Only what the app needs; server-only fields stay here. */
function toChatMessage(message: Prisma.MessageGetPayload<{ include: typeof messageInclude }>) {
  return {
    id: message.id,
    channelId: message.channelId,
    userId: message.userId,
    content: message.content,
    pinned: message.pinned,
    replyToId: message.replyToId,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    user: message.user,
    replyTo: message.replyTo,
    reactions: message.reactions,
  };
}

const viewingRoom = (channelId: string) => `viewing:${channelId}`;

/** People with this channel open on screen right now. */
export async function getUserIdsViewingChannel(
  io: SocketIOServer | undefined,
  channelId: string
): Promise<Set<string>> {
  if (!io) return new Set();
  const sockets = await io.in(viewingRoom(channelId)).fetchSockets();
  return new Set(sockets.map((s) => (s.data as { userId: string }).userId));
}

// ---------------------------------------------------------------------------
// Chat server factory
// ---------------------------------------------------------------------------

export function createChatServer(
  httpServer: HTTPServer,
  prisma: PrismaClient,
  jwtSecret: string,
  corsOrigin: string | string[],
  logger: FastifyBaseLogger,
  redis: Redis,
  onChannelMessageCreated?: (payload: {
    messageId: string;
    channelId: string;
    groupId: string;
    userId: string;
    name: string;
    username: string | null;
    content: string;
  }) => Promise<void>
): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
    },
  });

  // ---- Auth middleware -------------------------------------------------
  io.use(async (socket, next) => {
    try {
      // Prefer HttpOnly cookie sent automatically by the browser; fall back to
      // the legacy auth.token field for backwards compatibility with older clients.
      let token = (socket.handshake.auth?.token ?? "") as string;
      if (!token) {
        const cookieHeader = socket.handshake.headers.cookie ?? "";
        const match = cookieHeader.match(/(?:^|;\s*)gem_token=([^;]+)/);
        token = match ? decodeURIComponent(match[1]) : "";
      }
      if (!token) return next(new Error("Authentication required"));

      const payload = verifyHS256JWT(token, jwtSecret);
      const userId = payload.sub as string;
      if (!userId) return next(new Error("Invalid token payload"));

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, email: true, username: true, tokenVersion: true },
      });
      if (!user) return next(new Error("User not found"));
      if (((payload.ver as number | undefined) ?? 0) !== user.tokenVersion) {
        return next(new Error("Session ended"));
      }

      socket.data.userId = userId;
      socket.data.user = { id: user.id, name: user.name, email: user.email, username: user.username };
      socket.data.sessionRoom = sessionRoom(token);
      next();
    } catch {
      next(new Error("Authentication failed"));
    }
  });

  // ---- Connection handler ---------------------------------------------
  io.on("connection", (rawSocket) => {
    const socket = rawSocket as AuthedSocket;
    const { user } = socket.data;
    logger.info({ userId: user.id, socketId: socket.id }, "Socket connected");
    void socket.join([userRoom(user.id), socket.data.sessionRoom]);

    // -- join:channel ---------------------------------------------------
    socket.on("join:channel", async (data: unknown) => {
      const parsed = JoinChannelSchema.safeParse(data);
      if (!parsed.success) {
        socket.emit("error", { code: "BAD_REQUEST", message: "channelId and groupId must be strings" });
        return;
      }
      const { channelId, groupId } = parsed.data;
      try {
        await requireChannelAccess(prisma, user.id, groupId, channelId);

        await socket.join(`channel:${channelId}`);
        socket.emit("joined:channel", { channelId });
        logger.info({ userId: user.id, channelId }, "Joined channel room");
      } catch (err) {
        if (err instanceof AppError) {
          socket.emit("error", { code: err.code ?? "FORBIDDEN", message: err.message });
          return;
        }
        logger.error(err, "join:channel error");
        socket.emit("error", { code: "INTERNAL", message: "Failed to join channel" });
      }
    });

    // -- leave:channel --------------------------------------------------
    socket.on("leave:channel", (data: unknown) => {
      const parsed = ChannelIdSchema.safeParse(data);
      if (!parsed.success) return;
      const channelId = parsed.data;
      socket.leave(`channel:${channelId}`);
      socket.leave(viewingRoom(channelId));
      socket.emit("left:channel", { channelId });
    });

    // -- channel:viewing ------------------------------------------------
    // The app reports whether the channel is on screen, so we don't push what's being read
    socket.on("channel:viewing", (data: unknown) => {
      const parsed = ViewingSchema.safeParse(data);
      if (!parsed.success) return;
      const { channelId, visible } = parsed.data;
      if (visible && socket.rooms.has(`channel:${channelId}`)) void socket.join(viewingRoom(channelId));
      else void socket.leave(viewingRoom(channelId));
    });

    // -- channel:message:send -------------------------------------------
    // One at a time, so quick messages keep the order they were typed in
    let sending: Promise<void> = Promise.resolve();
    socket.on("channel:message:send", (data: unknown) => {
      sending = sending.then(() => sendMessage(data)).catch((err) => logger.error(err, "channel:message:send error"));
    });

    const sendMessage = async (data: unknown): Promise<void> => {
      const parsed = SendMessageSchema.safeParse(data);
      if (!parsed.success) {
        socket.emit("error", { code: "BAD_REQUEST", message: "Invalid channel message payload" });
        return;
      }
      const { channelId, content, replyToId, clientId } = parsed.data;
      const trimmed = content.trim();
      if (!trimmed) {
        socket.emit("error", { code: "BAD_REQUEST", message: "Message content is empty", clientId });
        return;
      }
      if (!socket.rooms.has(`channel:${channelId}`)) {
        socket.emit("error", { code: "FORBIDDEN", message: "Join the channel room first", clientId });
        return;
      }
      const quota = await consumeChatQuota(redis, user.id);
      if (quota.limited) {
        socket.emit("error", {
          code: "RATE_LIMITED",
          message: `Too many messages. Try again in ${quota.retryAfterSeconds}s`,
          retryAfterSeconds: quota.retryAfterSeconds,
          clientId,
        });
        return;
      }
      try {
        const channel = await prisma.channel.findUnique({
          where: { id: channelId },
          select: { id: true, groupId: true },
        });
        if (!channel) {
          socket.emit("error", { code: "NOT_FOUND", message: "Channel not found", clientId });
          return;
        }
        // Membership or the channel invite may have ended since the room was joined
        let access;
        try {
          access = await requireChannelAccess(prisma, user.id, channel.groupId, channelId);
        } catch (err) {
          if (!(err instanceof AppError)) throw err;
          socket.leave(`channel:${channelId}`);
          socket.emit("error", { code: "FORBIDDEN", message: err.message, clientId });
          return;
        }
        if (access.membership.mutedUntil && access.membership.mutedUntil > new Date()) {
          socket.emit("error", { code: "MUTED", message: "You are muted in this group", clientId });
          return;
        }
        if (replyToId) {
          const target = await prisma.message.findFirst({
            where: { id: replyToId, channelId },
            select: { id: true },
          });
          if (!target) {
            socket.emit("error", { code: "BAD_REQUEST", message: "The message you're replying to is gone", clientId });
            return;
          }
        }
        // The app resends when it never heard back, so check whether this one already arrived
        const sentKey = clientId ? `chat:sent:${user.id}:${clientId}` : null;
        const alreadySentId = sentKey ? await redis.get(sentKey) : null;
        if (alreadySentId) {
          const sent = await prisma.message.findUnique({ where: { id: alreadySentId }, include: messageInclude });
          if (sent) {
            socket.emit("channel:message:new", { ...toChatMessage(sent), clientId });
            return;
          }
        }
        const message = await prisma.message.create({
          data: {
            channelId,
            userId: user.id,
            content: trimmed,
            ...(replyToId ? { replyToId } : {}),
          },
          include: messageInclude,
        });
        if (sentKey) await redis.set(sentKey, message.id, "EX", 600);
        io.to(`channel:${channelId}`).emit("channel:message:new", { ...toChatMessage(message), clientId });
        if (onChannelMessageCreated) {
          void Promise.resolve(onChannelMessageCreated({
            messageId: message.id,
            channelId,
            groupId: channel.groupId,
            userId: user.id,
            name: user.name,
            username: user.username ?? null,
            content: message.content,
          })).catch((err) => logger.error(err, "Notifying about a channel message failed"));
        }
      } catch (err) {
        logger.error(err, "channel:message:send error");
        socket.emit("error", { code: "INTERNAL", message: "Failed to persist channel message", clientId });
      }
    };

    // -- channel:typing:start -------------------------------------------
    socket.on("channel:typing:start", (data: unknown) => {
      const parsed = ChannelIdSchema.safeParse(data);
      if (!parsed.success) return;
      const channelId = parsed.data;
      if (!socket.rooms.has(`channel:${channelId}`)) return;
      socket.to(`channel:${channelId}`).emit("channel:typing:start", {
        userId: user.id,
        name: user.name,
        channelId,
      });
    });

    // -- channel:typing:stop --------------------------------------------
    socket.on("channel:typing:stop", (data: unknown) => {
      const parsed = ChannelIdSchema.safeParse(data);
      if (!parsed.success) return;
      const channelId = parsed.data;
      if (!socket.rooms.has(`channel:${channelId}`)) return;
      socket.to(`channel:${channelId}`).emit("channel:typing:stop", {
        userId: user.id,
        channelId,
      });
    });

    // -- disconnect -----------------------------------------------------
    socket.on("disconnect", () => {
      logger.info({ userId: user.id, socketId: socket.id }, "Socket disconnected");
    });
  });

  return io;
}
