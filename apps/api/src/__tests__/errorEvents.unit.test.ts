import { describe, expect, it } from "vitest";
import { scrubErrorEvent } from "../lib/errorEvents.js";

describe("error reports", () => {
  it("leave out logins, request bodies and addresses", () => {
    const event = scrubErrorEvent({
      type: undefined,
      user: { ip_address: "203.0.113.7" },
      request: {
        method: "POST",
        url: "https://api.example/events/1?token=secret",
        query_string: "token=secret",
        data: "secret",
        cookies: { gem_token: "secret" },
        headers: { Cookie: "gem_token=secret", authorization: "Bearer secret", "cf-connecting-ip": "203.0.113.7", accept: "*/*" },
      },
    });
    expect(JSON.stringify(event)).not.toMatch(/secret|203\.0\.113\.7/);
    expect(event.request).toEqual({ method: "POST", url: "https://api.example/events/1", headers: { accept: "*/*" } });
  });
});
