import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { API_BASE, DB_URL, readDevToken } from "./integrationEnv.js";

// Pins current poll behaviour so the routes can move out of server.ts safely.
const tokens: Record<"owner" | "admin" | "member" | "outsider", string> = { owner: "", admin: "", member: "", outsider: "" };
let groupId = "";

async function tokenFor(email: string) {
  const res = await fetch(`${API_BASE}/auth/dev-token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(`dev-token ${email}: ${res.status} ${await res.text()}`);
  return (await readDevToken(res)).token;
}

function call(who: keyof typeof tokens, method: string, path: string, body?: unknown) {
  return fetch(`${API_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${tokens[who]}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createPoll(who: keyof typeof tokens, question = `Poll ${Math.random().toString(36).slice(2, 8)}?`) {
  const res = await call(who, "POST", `/groups/${groupId}/polls`, {
    question,
    options: [{ title: "Saturday", dateTime: "" }, { title: "Sunday", location: "Park" }],
  });
  expect(res.status).toBe(201);
  return (await res.json()).poll;
}

describe("Polls integration", () => {
  beforeAll(async () => {
    tokens.owner = await tokenFor("owner@gem.dev");
    tokens.admin = await tokenFor("admin@gem.dev");
    tokens.member = await tokenFor("member@gem.dev");
    tokens.outsider = await tokenFor("admin@example.com"); // seeded, in no group
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    try {
      const r = await client.query<{ id: string }>(`SELECT id FROM "Group" WHERE name = 'Demo GEM' LIMIT 1`);
      groupId = r.rows[0].id;
    } finally {
      await client.end();
    }
  });

  it("creates a poll with ordered options and trims input", async () => {
    const poll = await createPoll("member", "  Where next?  ");
    expect(poll.question).toBe("Where next?");
    expect(poll.isCreator).toBe(true);
    expect(poll.options.map((o: { title: string; order: number }) => [o.order, o.title])).toEqual([[1, "Saturday"], [2, "Sunday"]]);
    expect(poll.options[0].dateTime).toBeNull();
    expect(poll.options[1].location).toBe("Park");
    expect(poll.options[0].votes).toEqual({ yes: 0, no: 0, maybe: 0, myAnswer: null });
  });

  it("rejects bad input with 400", async () => {
    const res = await call("member", "POST", `/groups/${groupId}/polls`, { question: "Q?", options: [] });
    expect(res.status).toBe(400);
  });

  it("lists and reads polls for members only", async () => {
    const poll = await createPoll("member");
    const list = await call("owner", "GET", `/groups/${groupId}/polls`);
    expect(list.status).toBe(200);
    const listed = (await list.json()).polls.find((p: { id: string }) => p.id === poll.id);
    expect(listed.isAdmin).toBe(true);
    expect(listed.isCreator).toBe(false);

    expect((await call("member", "GET", `/polls/${poll.id}`)).status).toBe(200);
    expect((await call("outsider", "GET", `/polls/${poll.id}`)).status).toBe(403);
    expect((await call("outsider", "GET", `/groups/${groupId}/polls`)).status).toBe(403);
    expect((await call("outsider", "POST", `/groups/${groupId}/polls`, { question: "Q?", options: [{ title: "A" }] })).status).toBe(403);
    expect((await call("member", "GET", `/polls/does-not-exist`)).status).toBe(400); // malformed id
    expect((await call("member", "GET", `/polls/clxxxxxxxxxxxxxxxxxxxxxxxxx`)).status).toBe(404); // well-formed, missing
  });

  it("counts votes, changes and removes them", async () => {
    const poll = await createPoll("owner");
    const [sat] = poll.options;
    const vote = (who: keyof typeof tokens, answer: string) => call(who, "POST", `/polls/${poll.id}/options/${sat.id}/vote`, { answer });

    expect((await vote("member", "yes")).status).toBe(204);
    expect((await vote("admin", "maybe")).status).toBe(204);
    expect((await vote("member", "no")).status).toBe(204); // changes, doesn't add
    expect((await vote("member", "sure")).status).toBe(400);
    expect((await vote("outsider", "yes")).status).toBe(403);

    let opt = (await (await call("member", "GET", `/polls/${poll.id}`)).json()).poll.options[0];
    expect(opt.votes).toEqual({ yes: 0, no: 1, maybe: 1, myAnswer: "no" });

    expect((await call("member", "DELETE", `/polls/${poll.id}/options/${sat.id}/vote`)).status).toBe(204);
    opt = (await (await call("member", "GET", `/polls/${poll.id}`)).json()).poll.options[0];
    expect(opt.votes).toEqual({ yes: 0, no: 0, maybe: 1, myAnswer: null });

    // An option from another poll is "not found" under this poll.
    const other = await createPoll("owner");
    expect((await call("member", "POST", `/polls/${poll.id}/options/${other.options[0].id}/vote`, { answer: "yes" })).status).toBe(404);
  });

  it("lets only the creator or an admin edit and delete", async () => {
    const poll = await createPoll("member");

    expect((await call("owner", "PATCH", `/polls/${poll.id}`, { question: "Renamed by owner?" })).status).toBe(200);
    const edited = await call("member", "PATCH", `/polls/${poll.id}`, { options: [{ title: "Friday" }] });
    expect(edited.status).toBe(200);
    const body = (await edited.json()).poll;
    expect(body.question).toBe("Renamed by owner?");
    expect(body.options.map((o: { title: string }) => o.title)).toEqual(["Friday"]);

    const ownersPoll = await createPoll("owner");
    expect((await call("member", "PATCH", `/polls/${ownersPoll.id}`, { question: "Nope?" })).status).toBe(403);
    expect((await call("member", "DELETE", `/polls/${ownersPoll.id}`)).status).toBe(403);
    expect((await call("admin", "DELETE", `/polls/${ownersPoll.id}`)).status).toBe(204);
    expect((await call("member", "DELETE", `/polls/${poll.id}`)).status).toBe(204);
    expect((await call("member", "GET", `/polls/${poll.id}`)).status).toBe(404);
  });
});
