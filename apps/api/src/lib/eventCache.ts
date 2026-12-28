import { cache } from "../clients.js";

/** Call after anything shown with an event changes: RSVPs, ratings, tags, invites, photos. */
export async function forgetCachedEvent(eventId: string, groupId: string) {
  await Promise.all([
    cache.delSet(`cache:event:${eventId}:keys`),
    cache.delSet(`cache:events:${groupId}:keys`),
  ]);
}
