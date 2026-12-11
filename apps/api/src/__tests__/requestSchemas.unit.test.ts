import { describe, expect, it } from "vitest";
import {
  pollCreateBodySchema,
  pollUpdateBodySchema,
  pollVoteBodySchema,
  templateCreateBodySchema,
  templateUpdateBodySchema,
  untaggedPreferenceBodySchema,
} from "../lib/requestSchemas.js";

const TAG = "cjld2cjxh0000qzrmn831i7rn";

describe("poll schemas", () => {
  it("trims, truncates and nulls empty optional text like the old handler", () => {
    const body = pollCreateBodySchema.parse({
      question: "  Where next?  ",
      options: [{ title: "x".repeat(100), description: "   ", location: " Park " }],
    });
    expect(body.question).toBe("Where next?");
    expect(body.options[0].title).toHaveLength(80);
    expect(body.options[0].description).toBeNull();
    expect(body.options[0].location).toBe("Park");
  });

  it("rejects a non-string question with a 400-style error instead of crashing", () => {
    expect(pollCreateBodySchema.safeParse({ question: 42, options: [{ title: "a" }] }).success).toBe(false);
  });

  it("requires 1 to 5 options, each with a title", () => {
    expect(pollCreateBodySchema.safeParse({ question: "q", options: [] }).success).toBe(false);
    expect(pollCreateBodySchema.safeParse({ question: "q", options: Array(6).fill({ title: "a" }) }).success).toBe(false);
    expect(pollCreateBodySchema.safeParse({ question: "q", options: [{ title: "  " }] }).success).toBe(false);
  });

  it("rejects an unparseable option date instead of storing Invalid Date", () => {
    expect(pollCreateBodySchema.safeParse({ question: "q", options: [{ title: "a", dateTime: "soon" }] }).success).toBe(false);
    expect(pollCreateBodySchema.safeParse({ question: "q", options: [{ title: "a", dateTime: "2026-12-20T18:00" }] }).success).toBe(true);
    const empty = pollCreateBodySchema.parse({ question: "q", options: [{ title: "a", dateTime: "" }] });
    expect(empty.options[0].dateTime).toBeNull();
  });

  it("lets updates send option ids and order, which the web client includes", () => {
    const body = pollUpdateBodySchema.parse({ options: [{ id: "o1", order: 1, title: "a" }] });
    expect(body.options?.[0].title).toBe("a");
    expect(body.question).toBeUndefined();
  });

  it("only accepts yes, no or maybe votes", () => {
    expect(pollVoteBodySchema.safeParse({ answer: "maybe" }).success).toBe(true);
    expect(pollVoteBodySchema.safeParse({ answer: "sure" }).success).toBe(false);
  });
});

describe("event template schemas", () => {
  it("requires name and title on create", () => {
    expect(templateCreateBodySchema.safeParse({ name: " ", title: "t" }).success).toBe(false);
    expect(templateCreateBodySchema.safeParse({ name: "n", title: "t", tagIds: [TAG] }).success).toBe(true);
  });

  it("caps tags at 3 and rejects non-positive numbers", () => {
    expect(templateCreateBodySchema.safeParse({ name: "n", title: "t", tagIds: [TAG, TAG, TAG, TAG] }).success).toBe(false);
    expect(templateCreateBodySchema.safeParse({ name: "n", title: "t", maxAttendees: -1 }).success).toBe(false);
    expect(templateCreateBodySchema.safeParse({ name: "n", title: "t", durationMinutes: 0 }).success).toBe(false);
  });

  it("lets updates clear fields with null and leaves unspecified fields out", () => {
    const body = templateUpdateBodySchema.parse({ details: null, maxAttendees: null });
    expect(body).toEqual({ details: null, maxAttendees: null });
  });
});

describe("untagged notification preference", () => {
  it("requires a boolean", () => {
    expect(untaggedPreferenceBodySchema.safeParse({ notifyUntaggedEvents: "yes" }).success).toBe(false);
    expect(untaggedPreferenceBodySchema.parse({ notifyUntaggedEvents: false })).toEqual({ notifyUntaggedEvents: false });
  });
});
