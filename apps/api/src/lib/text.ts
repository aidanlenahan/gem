

export function sanitizeNotifText(text: string): string {
  return text.replace(/[\r\n\t]/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 200);
}

// P3: Strip control chars and truncate user-controlled values before they appear
// in log entries, preventing log injection into SIEM / aggregator rules.
export function sanitizeForLog(s: string, maxLen = 200): string {
  return s.replace(/[\r\n\t]/g, " ").slice(0, maxLen);
}
