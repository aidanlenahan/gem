import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { API_BASE, DB_URL, readDevToken } from "./integrationEnv.js";


let token = "";
let eventId = "";
let groupId = "";

async function getDevToken(email: string) {
  const response = await fetch(`${API_BASE}/auth/dev-token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to get dev token: ${response.status} ${body}`);
  }

  return (await readDevToken(response)).token;
}

describe("Phase 8 calendar integration", () => {
  beforeAll(async () => {
    token = await getDevToken("owner@gem.dev");

    // Own event, so this file doesn't depend on another test file running first.
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    try {
      const result = await client.query<{ id: string }>(`SELECT id FROM "Group" WHERE name = 'Demo GEM' LIMIT 1`);
      if (result.rows.length === 0) throw new Error("Seeded group 'Demo GEM' not found");
      groupId = result.rows[0].id;
    } finally {
      await client.end();
    }

    const created = await fetch(`${API_BASE}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        groupId,
        title: "Calendar Test Event",
        dateTime: new Date(Date.now() + 2 * 86400000).toISOString(),
        location: "Test Location",
      }),
    });
    if (created.status !== 201) throw new Error(`Could not create event: ${created.status} ${await created.text()}`);
    eventId = (await created.json()).event.id;
  });

  it("serves single-event ICS export", async () => {
    const response = await fetch(`${API_BASE}/events/${eventId}/calendar.ics`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type") || "").toContain("text/calendar");

    const body = await response.text();
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).toContain("BEGIN:VEVENT");
    // UID domain comes from WEB_BASE_URL; only the event id part is stable.
    expect(body).toMatch(new RegExp(`UID:${eventId}@[\\w.-]+`));
  });

  it("serves Google Calendar deep-link payload", async () => {
    const response = await fetch(
      `${API_BASE}/events/${eventId}/calendar/google-link`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    expect(response.status).toBe(200);

    const data = (await response.json()) as {
      provider: string;
      url: string;
      eventId: string;
    };

    expect(data.provider).toBe("google");
    expect(data.eventId).toBe(eventId);
    expect(data.url).toContain("https://calendar.google.com/calendar/render?");
    expect(data.url).toContain("action=TEMPLATE");
  });

  it("serves group ICS feed and exposes sync headers after webhook", async () => {
    const webhookResponse = await fetch(`${API_BASE}/calendar/sync/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-calendar-webhook-secret": process.env.CALENDAR_WEBHOOK_SECRET ?? "",
      },
      body: JSON.stringify({
        groupId,
        eventId,
        reason: "manual",
      }),
    });

    expect(webhookResponse.status).toBe(202);

    const response = await fetch(`${API_BASE}/groups/${groupId}/calendar.ics`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type") || "").toContain("text/calendar");
    expect(response.headers.get("x-gem-calendar-revision")).toBeTruthy();
    expect(response.headers.get("x-gem-calendar-last-synced-at")).toBeTruthy();

    const body = await response.text();
    expect(body).toContain("BEGIN:VCALENDAR");
  });
});
