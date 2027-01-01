import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "crypto";
import { Redis } from "ioredis";
import { Client } from "pg";
import sharp from "sharp";
import { io, type Socket } from "socket.io-client";
import { API_BASE, DB_URL } from "./integrationEnv.js";

// Who can see and do what. Everything runs in a group made for this file.

type Person = {
  id: string;
  cookies: Map<string, string>;
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any; headers: Headers }>;
};

const db = new Client({ connectionString: DB_URL });
const run = randomUUID().slice(0, 8);
const sockets: Socket[] = [];
let owner: Person, member: Person, other: Person, pending: Person, outsider: Person;
let groupId = "";
let outsiderGroupId = "";
let openChannel = "";
let secretChannel = "";

async function signIn(email: string): Promise<Person> {
  const cookies = new Map<string, string>();
  const send = async (method: string, path: string, body?: unknown) => {
    const isForm = body instanceof FormData;
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      signal: AbortSignal.timeout(10_000),
      headers: {
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) cookies.set(name, value);
    }
    const type = res.headers.get("content-type") ?? "";
    const text = type.startsWith("image/") ? await res.arrayBuffer() : await res.text();
    return {
      status: res.status,
      headers: res.headers,
      body: typeof text === "string" && type.includes("json") ? JSON.parse(text) : text,
    };
  };
  const { body } = await send("POST", "/auth/dev-token", { email });
  return { id: body.user.id, cookies, call: send };
}

const newId = () => `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;

async function newUser(name: string): Promise<Person> {
  const id = newId();
  const email = `${name}-${run}@gem.test`;
  await db.query(
    `INSERT INTO "User" (id, email, name, username, "emailVerified", "updatedAt") VALUES ($1, $2, $3, $4, true, now())`,
    [id, email, name, `${name}_${run}`]
  );
  return signIn(email);
}

const join = (userId: string, group: string, role = "member", status = "active") =>
  db.query(
    `INSERT INTO "Membership" (id, "userId", "groupId", role, status) VALUES ($1, $2, $3, $4, $5)`,
    [randomUUID(), userId, group, role, status]
  );

async function connect(person: Person): Promise<Socket> {
  const socket = io(API_BASE, {
    transports: ["websocket"],
    reconnection: false,
    auth: { token: person.cookies.get("gem_token") },
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
  return socket;
}

const next = (socket: Socket, event: string, ms = 5000) =>
  new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event} within ${ms}ms`)), ms);
    socket.once(event, (data: unknown) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

async function say(socket: Socket, channelId: string, content: string, replyToId?: string) {
  const joined = next(socket, "joined:channel");
  socket.emit("join:channel", { channelId, groupId });
  await joined;
  const sent = next(socket, "channel:message:new");
  socket.emit("channel:message:send", { channelId, content, ...(replyToId ? { replyToId } : {}) });
  return sent;
}

async function upload(person: Person, eventId: string, image: Buffer, caption?: string) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(image)], { type: "image/jpeg" }), "night out.jpg");
  if (caption) form.append("caption", caption);
  return person.call("POST", `/events/${eventId}/media`, form);
}

const inbox = async (person: Person) =>
  (await person.call("GET", "/notifications/inbox")).body.notifications as Array<{ title: string; body: string }>;

async function waitFor<T>(read: () => Promise<T>, ok: (value: T) => boolean): Promise<T> {
  let value = await read();
  for (let i = 0; i < 40 && !ok(value); i++) {
    await new Promise((r) => setTimeout(r, 100));
    value = await read();
  }
  return value;
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

async function newEvent(title: string, extra: Record<string, unknown> = {}) {
  const res = await owner.call("POST", "/events", { groupId, title, dateTime: inDays(3), ...extra });
  expect(res.status).toBe(201);
  return res.body.event.id as string;
}

beforeAll(async () => {
  await db.connect();
  const admin = await signIn("owner@gem.dev"); // listed in ADMIN_EMAILS
  expect((await admin.call("PATCH", "/admin/dev/config", { mediaUploadEnabled: true })).status).toBe(200);

  owner = await newUser("owner");
  member = await newUser("member");
  other = await newUser("other");
  pending = await newUser("pending");
  outsider = await newUser("outsider");
  groupId = newId();
  outsiderGroupId = newId();
  for (const [id, ownerId] of [[groupId, owner.id], [outsiderGroupId, outsider.id]]) {
    await db.query(
      `INSERT INTO "Group" (id, name, "ownerId", "mediaUploadEnabled", "updatedAt") VALUES ($1, $1, $2, true, now())`,
      [id, ownerId]
    );
    await join(ownerId, id, "owner");
  }
  await join(member.id, groupId);
  await join(other.id, groupId);
  await join(pending.id, groupId, "member", "pending");
  openChannel = (await owner.call("POST", `/groups/${groupId}/channels`, { name: "open" })).body.channel.id;
  secretChannel = (await owner.call("POST", `/groups/${groupId}/channels`, { name: "secret", isInviteOnly: true })).body.channel.id;
});

afterAll(async () => {
  for (const socket of sockets) socket.close();
  await db.query(`DELETE FROM "Group" WHERE id = ANY($1)`, [[groupId, outsiderGroupId]]);
  await db.query(`DELETE FROM "User" WHERE email LIKE $1`, [`%-${run}@gem.test`]);
  await db.end();
});

describe("invite-only channels", () => {
  const base = () => `/groups/${groupId}/channels/${secretChannel}`;

  it("stay closed to members who weren't invited", async () => {
    const message = await say(await connect(owner), secretChannel, "for invited people");
    for (const [method, path, body] of [
      ["GET", "/messages"],
      ["POST", "/subscribe"],
      ["POST", "/read"],
      ["POST", `/messages/${message.id}/react`, { emoji: "👍" }],
    ] as const) {
      expect((await member.call(method, base() + path, body)).status, `${method} ${path}`).toBe(403);
    }
    const { body } = await member.call("GET", `/groups/${groupId}/channels`);
    expect(body.channels.map((c: { id: string }) => c.id)).not.toContain(secretChannel);
    expect((await owner.call("GET", `${base()}/messages`)).status).toBe(200);
  });

  it("open once invited and close again when removed, on open connections too", async () => {
    expect((await owner.call("PUT", `${base()}/subscribers/${member.id}`)).status).toBe(204);
    expect((await member.call("GET", `${base()}/messages`)).status).toBe(200);

    const socket = await connect(member);
    await say(socket, secretChannel, "I'm in");
    const removed = next(socket, "channel:removed");
    expect((await owner.call("DELETE", `${base()}/subscribers/${member.id}`)).status).toBe(204);
    expect(await removed).toEqual({ channelId: secretChannel });

    const refused = next(socket, "error");
    socket.emit("channel:message:send", { channelId: secretChannel, content: "still here?" });
    expect((await refused).code).toBe("FORBIDDEN");
  });

  it("can't be quoted into another channel", async () => {
    const secret = await say(await connect(owner), secretChannel, "the surprise");
    const socket = await connect(member);
    await say(socket, openChannel, "hello");
    const refused = next(socket, "error");
    socket.emit("channel:message:send", { channelId: openChannel, content: "look", replyToId: secret.id });
    expect((await refused).code).toBe("BAD_REQUEST");
  });

  it("don't notify people outside them", async () => {
    await say(await connect(owner), openChannel, `everyone ${run}`);
    const rows = await waitFor(() => inbox(member), (n) => n.some((x) => x.body === `everyone ${run}`));
    expect(rows.some((n) => n.body === `everyone ${run}`)).toBe(true);
    expect(rows.some((n) => n.title.includes("#secret"))).toBe(false);
    expect(await inbox(pending)).toEqual([]);
  });
});

describe("emails", () => {
  it("aren't in chat or RSVP lists", async () => {
    const eventId = await newEvent("RSVP list");
    expect((await member.call("POST", `/events/${eventId}/rsvps`, { status: "yes" })).status).toBe(201);
    const messages = await member.call("GET", `/groups/${groupId}/channels/${openChannel}/messages`);
    const attendance = await other.call("GET", `/events/${eventId}/attendance`);
    expect(messages.body.messages.length).toBeGreaterThan(0);
    expect(attendance.body.attendees[0].user.name).toBe("member");
    expect(JSON.stringify([messages.body, attendance.body])).not.toContain("@gem.test");
  });
});

describe("private events", () => {
  it("are hidden from the calendar, the event page and people waiting for approval", async () => {
    const secret = await newEvent("Surprise party", { isPrivate: true });
    const open = await newEvent("Picnic");
    const calendar = await member.call("GET", `/groups/${groupId}/calendar.ics`);
    expect(calendar.body).toContain("Picnic");
    expect(calendar.body).not.toContain("Surprise party");
    expect((await member.call("GET", `/events/${secret}`)).status).toBe(403);
    expect((await pending.call("GET", `/events/${open}`)).status).toBe(403);
  });
});

describe("photos", () => {
  const photo = () =>
    sharp({ create: { width: 3200, height: 1600, channels: 3, background: "#4466aa" } })
      .jpeg()
      .withExif({ IFD0: { Make: "Apple" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 42/1 0/1" } })
      .toBuffer();

  it("upload, shrink, and forget where they were taken", async () => {
    const eventId = await newEvent("Photo night");
    const res = await upload(member, eventId, await photo(), "cheers");
    expect(res.status).toBe(201);
    const asset = res.body.mediaAsset;
    expect(asset).toMatchObject({ caption: "cheers", width: 2560, height: 1280, exifData: { Make: "Apple" } });
    expect(JSON.stringify(asset.exifData)).not.toContain("GPS");

    const file = await other.call("GET", new URL(asset.url).pathname);
    expect(file.status).toBe(200);
    expect(file.headers.get("cache-control")).toMatch(/^private/);
    expect((await sharp(Buffer.from(file.body)).metadata()).exif).toBeUndefined();
    const thumb = await other.call("GET", new URL(asset.thumbUrl).pathname);
    expect((await sharp(Buffer.from(thumb.body)).metadata()).width).toBe(480);

    expect((await outsider.call("GET", new URL(asset.url).pathname)).status).toBe(403);
    expect((await owner.call("DELETE", `/events/${eventId}`)).status).toBe(204);
    expect((await owner.call("GET", new URL(asset.url).pathname)).status).toBe(404);
  });

  it("refuse files that aren't photos", async () => {
    const eventId = await newEvent("Not a photo");
    expect((await upload(member, eventId, Buffer.from("<svg onload=alert(1)>....."))).status).toBe(415);
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64)]);
    expect((await upload(member, eventId, broken)).status).toBe(415);
  });

  it("of private events stay out of the gallery and albums", async () => {
    const eventId = await newEvent("Private photos", { isPrivate: true });
    const asset = (await upload(owner, eventId, await photo())).body.mediaAsset;
    const album = (await owner.call("POST", `/groups/${groupId}/albums`, { name: "Best of" })).body.album;
    await owner.call("POST", `/groups/${groupId}/albums/${album.id}/assets`, { assetId: asset.id });
    await owner.call("PATCH", `/groups/${groupId}/albums/${album.id}`, { coverAssetId: asset.id });

    const seen = await Promise.all([
      member.call("GET", `/groups/${groupId}/photos`),
      member.call("GET", `/groups/${groupId}/albums`),
      member.call("GET", `/groups/${groupId}/albums/${album.id}/photos`),
    ]);
    expect(seen.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(JSON.stringify(seen.map((r) => r.body))).not.toContain(asset.url);
    expect((await owner.call("GET", `/groups/${groupId}/photos`)).body.media[0].id).toBe(asset.id);
  });

  it("in albums can't be reached through another group", async () => {
    const album = (await owner.call("POST", `/groups/${groupId}/albums`, { name: "Ours" })).body.album;
    const path = `/groups/${outsiderGroupId}/albums/${album.id}`;
    expect((await outsider.call("GET", `${path}/photos`)).status).toBe(404);
    expect((await outsider.call("PATCH", path, { name: "Mine" })).status).toBe(404);
    expect((await outsider.call("DELETE", path)).status).toBe(404);
  });
});

describe("events", () => {
  it("stop taking a yes when full, even at the same moment", async () => {
    const eventId = await newEvent("Small table", { maxAttendees: 1 });
    const answers = await Promise.all(
      [member, other].map((p) => p.call("POST", `/events/${eventId}/rsvps`, { status: "yes" }))
    );
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    const refused = answers[0].status === 409 ? member : other;
    expect((await refused.call("POST", `/events/${eventId}/rsvps`, { status: "maybe" })).status).toBe(201);
  });

  it("show a new rating straight away", async () => {
    const eventId = await newEvent("Rated");
    await member.call("GET", `/events/${eventId}`);
    await member.call("POST", `/events/${eventId}/ratings`, { value: 4 });
    expect((await member.call("GET", `/events/${eventId}`)).body.event.myRating).toBe(4);
  });

  it("tell people about every edit and about cancelling", async () => {
    const eventId = await newEvent("Trip");
    // Not member: they may have used up their 3 RSVPs a minute in the tests above
    expect((await other.call("POST", `/events/${eventId}/rsvps`, { status: "yes" })).status).toBe(201);
    await owner.call("PATCH", `/events/${eventId}`, { location: "Pier 1" });
    await owner.call("PATCH", `/events/${eventId}`, { dateTime: inDays(5) });
    await owner.call("DELETE", `/events/${eventId}`);
    const rows = await waitFor(() => inbox(other), (n) => n.some((x) => x.title === "Event cancelled: Trip"));
    const about = rows.filter((n) => n.title.endsWith(": Trip")).map((n) => n.title + " / " + n.body);
    expect(about).toContain("Event cancelled: Trip / owner deleted this event.");
  });
});

describe("push", () => {
  it("keeps one subscription per device", async () => {
    const keys = { auth: "a".repeat(24), p256dh: "b".repeat(88) };
    const phone = `https://web.push.apple.com/phone-${run}`;
    const laptop = `https://fcm.googleapis.com/fcm/send/laptop-${run}`;
    for (const endpoint of [phone, laptop, phone]) {
      expect((await member.call("POST", "/notifications/subscribe", { endpoint, keys })).status).toBe(201);
    }
    const saved = async () =>
      (await db.query(`SELECT endpoint FROM "NotificationSubscription" WHERE "userId" = $1 ORDER BY 1`, [member.id])).rows.map((r) => r.endpoint);
    expect(await saved()).toEqual([laptop, phone]);
    await member.call("DELETE", "/notifications/subscribe", { endpoint: laptop });
    expect(await saved()).toEqual([phone]);
  });
});

describe("sessions", () => {
  it("survive several renewals at once", async () => {
    // dev-token starts a full session, including the refresh cookie
    const tab = await newUser("tabs");
    const results = await Promise.all(Array.from({ length: 6 }, () => tab.call("POST", "/auth/refresh")));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect((await tab.call("GET", "/users/me")).status).toBe(200);
  });

  it("end on logout, including the live connection", async () => {
    const person = await newUser("leaver");
    const socket = await connect(person);
    const closed = next(socket, "disconnect");
    const refresh = person.cookies.get("refresh_token")!;
    await person.call("POST", "/auth/logout");
    await closed;
    person.cookies.set("refresh_token", refresh);
    expect((await person.call("POST", "/auth/refresh")).status).toBe(401);
  });

  it("end everywhere else when the password changes", async () => {
    const email = `changer-${run}@gem.test`;
    const here = await newUser("changer");
    const elsewhere = await signIn(email);
    // borrow the seeded password
    await db.query(
      `UPDATE "User" SET "passwordHash" = (SELECT "passwordHash" FROM "User" WHERE email = 'owner@gem.dev') WHERE id = $1`,
      [here.id]
    );
    const changed = await here.call("POST", "/auth/change-password", {
      currentPassword: "password",
      newPassword: "Different9x",
    });
    expect(changed.status).toBe(200);
    expect((await here.call("GET", "/users/me")).status).toBe(200);
    expect((await elsewhere.call("GET", "/users/me")).status).toBe(401);
    expect((await elsewhere.call("POST", "/auth/refresh")).status).toBe(401);
  });

  it("stop chat for a removed member", async () => {
    const guest = await newUser("guest");
    await join(guest.id, groupId);
    const socket = await connect(guest);
    await say(socket, openChannel, "hi all");
    const removed = next(socket, "channel:removed");
    expect((await owner.call("DELETE", `/groups/${groupId}/members/${guest.id}`)).status).toBe(204);
    await removed;
    const refused = next(socket, "error");
    socket.emit("channel:message:send", { channelId: openChannel, content: "can you see this" });
    expect((await refused).code).toBe("FORBIDDEN");
  });
});

describe("deleting an account", () => {
  it("keeps the group and its events for everyone else", async () => {
    const host = await newUser("host");
    const guest = await newUser("heir");
    const group = newId();
    await db.query(`INSERT INTO "Group" (id, name, "ownerId", "updatedAt") VALUES ($1, 'Hosted', $2, now())`, [group, host.id]);
    await join(host.id, group, "owner");
    await join(guest.id, group);
    const event = (await host.call("POST", "/events", { groupId: group, title: "Hosted", dateTime: inDays(2) })).body.event;
    await host.call("POST", `/events/${event.id}/invites`, { userId: guest.id });

    // The code goes out by email, so put a known one where the API looks for it
    const redis = new Redis(process.env.REDIS_URL!);
    await redis.set(`account-deletion:${host.id}`, "123456", "EX", 60);
    await redis.quit();
    expect((await host.call("DELETE", "/users/me", { code: "123456" })).status).toBe(204);

    expect((await guest.call("GET", `/events/${event.id}`)).status).toBe(200);
    const { rows } = await db.query(`SELECT "ownerId" FROM "Group" WHERE id = $1`, [group]);
    expect(rows[0].ownerId).toBe(guest.id);
    await db.query(`DELETE FROM "Group" WHERE id = $1`, [group]);
  });
});
