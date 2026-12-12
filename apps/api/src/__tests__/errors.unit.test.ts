import { describe, expect, it, vi } from "vitest";
import type { FastifyReply, FastifyRequest } from "fastify";
import { errorHandler } from "../lib/errors.js";

function fakes() {
  const log = { error: vi.fn(), warn: vi.fn() };
  const request = { server: { log }, method: "GET", url: "/groups/x/polls" } as unknown as FastifyRequest;
  const sent: { status?: number; body?: unknown } = {};
  const reply = {
    status(code: number) { sent.status = code; return this; },
    send(body: unknown) { sent.body = body; return this; },
  } as unknown as FastifyReply;
  return { log, request, reply, sent };
}

describe("errorHandler", () => {
  it("logs unexpected errors under `err` so pino keeps the message, code and stack", async () => {
    const { log, request, reply, sent } = fakes();
    const boom = Object.assign(new Error("Timed out fetching a new connection from the pool"), { code: "P2024" });

    await errorHandler(boom, request, reply);

    expect(sent.status).toBe(500);
    expect(sent.body).toEqual({ error: "Internal server error", code: "INTERNAL_ERROR" });
    const [fields, msg] = log.error.mock.calls[0];
    expect(msg).toBe("Unhandled error");
    expect(fields.err).toBe(boom);
    expect(fields.url).toBe("/groups/x/polls");
  });
});
