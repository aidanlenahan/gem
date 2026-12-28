import { describe, expect, it } from "vitest";
import { defaultsToOn, groupSubscriptionsByUser, resolveRecipients } from "../lib/notificationAudience.js";

describe("who gets notified", () => {
  const memberIds = ["a", "b", "c", "d"];
  const who = (extra: object) => [...resolveRecipients({ memberIds, ...extra })];

  it("leaves out whoever did it and anyone already told", () => {
    expect(who({ actorUserId: "a", excludeUserIds: ["b"] })).toEqual(["c", "d"]);
  });

  it("never reaches people without access, even when named", () => {
    expect(who({ recipientUserIds: ["b", "c", "outsider"], allowedUserIds: ["c"] })).toEqual(["c"]);
    expect(who({ allowedUserIds: [] })).toEqual([]);
  });

  it("keeps every device a person has", () => {
    const subs = [{ userId: "a", id: 1 }, { userId: "b", id: 2 }, { userId: "a", id: 3 }];
    expect(groupSubscriptionsByUser(subs).get("a")?.map((s) => s.id)).toEqual([1, 3]);
  });

  it("doesn't email about every chat message unless asked", () => {
    expect(defaultsToOn("chat_message", "email")).toBe(false);
    expect(defaultsToOn("chat_message", "push")).toBe(true);
    expect(defaultsToOn("event_changed", "email")).toBe(true);
  });
});
