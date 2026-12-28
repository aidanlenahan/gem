

export function getWebLoginUrl() {
  return `${(process.env.WEB_BASE_URL || "").replace(/\/$/, "")}/login`;
}

export function buildCalendarFeedUrl(token: string) {
  const apiBase = (process.env.API_BASE_URL || "").replace(/\/$/, "");
  return `${apiBase}/calendar/group-feed/${token}.ics`;
}

export function buildGroupInviteUrl(inviteCode: string) {
  const webBase = (process.env.WEB_BASE_URL || "").replace(/\/$/, "");
  return `${webBase}/groups?invite=${encodeURIComponent(inviteCode)}`;
}

export function buildUserCalendarFeedUrl(token: string) {
  const apiBase = (process.env.API_BASE_URL || "").replace(/\/$/, "");
  return `${apiBase}/calendar/user-feed/${token}.ics`;
}
