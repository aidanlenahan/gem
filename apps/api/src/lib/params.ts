import { z } from "zod";
import { schemas } from "./validation.js";

export const updateEventParamsSchema = z.object({
  id: schemas.id,
});

// ============================================================================
// New Zod Schemas (Phase 10+)
// ============================================================================

export const groupIdParamsSchema = z.object({
  groupId: schemas.id,
});
