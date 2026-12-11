import { z } from "zod";
import { schemas } from "./validation.js";

// Request body schemas for routes that used to cast `request.body` and check
// fields by hand. Text helpers keep the old behaviour: trim, then cut to the
// column's length; optional text that is empty becomes null.

const requiredText = (max: number, message: string) =>
  z.string().trim().min(1, message).transform((s) => s.slice(0, max));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .transform((s) => s.slice(0, max) || null)
    .nullish();

// "" means no date (older clients send it); anything else must parse.
const parseableDate = z
  .string()
  .transform((v) => v.trim() || null)
  .refine((v) => v === null || !Number.isNaN(Date.parse(v)), "Invalid date")
  .nullish();

// ── Polls ────────────────────────────────────────────────────────────────────

const pollOptionSchema = z.object({
  title: requiredText(80, "Each option needs a title"),
  dateTime: parseableDate,
  description: optionalText(200),
  location: optionalText(200),
});

const pollOptions = z
  .array(pollOptionSchema)
  .min(1, "1–5 options required")
  .max(5, "1–5 options required");

export const pollCreateBodySchema = z.object({
  question: requiredText(200, "Question is required"),
  options: pollOptions,
});

export const pollUpdateBodySchema = z.object({
  question: requiredText(200, "Question is required").optional(),
  options: pollOptions.optional(),
});

export const pollVoteBodySchema = z.object({
  answer: z.enum(["yes", "no", "maybe"]),
});

// ── Event templates ──────────────────────────────────────────────────────────

const templateFields = {
  name: requiredText(80, "Template name is required"),
  title: requiredText(100, "Event title is required"),
  details: optionalText(3000),
  durationMinutes: z.number().int().positive().max(60 * 24 * 14).nullish(),
  location: optionalText(200),
  maxAttendees: z.number().int().positive().nullish(),
  isPrivate: z.boolean().optional(),
  tagIds: z.array(schemas.id).max(3, "You can add up to 3 tags per event").optional(),
};

export const templateCreateBodySchema = z.object(templateFields);
export const templateUpdateBodySchema = z.object(templateFields).partial();

// ── Notification preferences ─────────────────────────────────────────────────

export const untaggedPreferenceBodySchema = z.object({
  notifyUntaggedEvents: z.boolean(),
});
