import { app } from "./app.js";
import { prisma, redis } from "./clients.js";
import { authSecret, configuredWebOrigins } from "./config.js";
import { notificationQueue } from "./jobs/notificationQueue.js";
import { createChatServer } from "./lib/chat.js";
import { setChatIo } from "./lib/live.js";
import { parseMentionedUsers, parseTagMentions } from "./lib/mentions.js";
import { sanitizeNotifText } from "./lib/text.js";

// Attach Socket.IO to the underlying HTTP server before listening
setChatIo(createChatServer(
  app.server,
  prisma,
  authSecret,
  configuredWebOrigins,
  app.log,
  redis,
  async ({ channelId, groupId, userId, name, username, content }) => {
    const channel = await prisma.channel.findUnique({
      where: { id: channelId },
      select: { id: true, name: true, tags: { select: { id: true } } },
    });
    if (!channel) return;
    const senderLabel = username ? `@${username}` : name;
    const mentioned = await parseMentionedUsers(content, groupId, userId);
    if (mentioned.length > 0) {
      const actorLabel = username ? `@${username}` : "Someone";
      for (const target of mentioned) {
        await notificationQueue.add("fanout", {
          type: "mention",
          groupId,
          actorUserId: userId,
          channelId: channel.id,
          recipientUserIds: [target.id],
          title: sanitizeNotifText(`${actorLabel} mentioned you in #${channel.name}`),
          body: sanitizeNotifText(content.slice(0, 140)),
          url: `/groups/${groupId}/channels/${channel.id}`,
        });
      }
    }

    // Tell each person once, about the most specific thing
    const told = new Set(mentioned.map((m) => m.id));
    const tagMentions = await parseTagMentions(content, groupId, userId);
    if (tagMentions.length > 0) {
      const actorLabel = username ? `@${username}` : "Someone";
      for (const tm of tagMentions) {
        const recipients = tm.recipientIds.filter((id) => !told.has(id));
        if (recipients.length === 0) continue;
        for (const id of recipients) told.add(id);
        await notificationQueue.add("fanout", {
          type: "mention",
          groupId,
          actorUserId: userId,
          channelId: channel.id,
          recipientUserIds: recipients,
          title: sanitizeNotifText(`${actorLabel} mentioned #${tm.tagName} in #${channel.name}`),
          body: sanitizeNotifText(content.slice(0, 140)),
          url: `/groups/${groupId}/channels/${channel.id}`,
        });
      }
    }

    await notificationQueue.add("fanout", {
      type: "chat_message",
      groupId,
      actorUserId: userId,
      channelId: channel.id,
      excludeUserIds: [...told],
      tagIds: channel.tags.map((t) => t.id),
      title: sanitizeNotifText(`${senderLabel} in #${channel.name}`),
      body: sanitizeNotifText(content.slice(0, 140)),
      url: `/groups/${groupId}/channels/${channel.id}`,
    });
  }
));
