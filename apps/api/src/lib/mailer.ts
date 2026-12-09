import nodemailer, { Transporter } from "nodemailer";

/** Escapes user-supplied strings before embedding them in HTML email bodies. */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

// ============================================================================
// Provider selection
// ============================================================================
//
// Two delivery providers are supported:
//
//   1. Cloudflare Email Sending (REST API) — used when CLOUDFLARE_ACCOUNT_ID and
//      CLOUDFLARE_EMAIL_API_TOKEN are both set. The FROM domain must be
//      onboarded to Email Sending in the Cloudflare dashboard.
//   2. SMTP via Nodemailer — used when SMTP_USER and SMTP_PASS are set and the
//      Cloudflare variables are not.
//
// When neither is configured, emails are skipped (and logged in development).

export type MailProvider = "cloudflare" | "smtp" | "none";

export function getMailProvider(): MailProvider {
  if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_EMAIL_API_TOKEN) return "cloudflare";
  if (process.env.SMTP_USER && process.env.SMTP_PASS) return "smtp";
  return "none";
}

export function isMailConfigured(): boolean {
  return getMailProvider() !== "none";
}

// ============================================================================
// SMTP transport
// ============================================================================

let _transporter: Transporter | null = null;
let _alertTransporter: Transporter | null = null;

function buildTransport(user: string, pass: string): Transporter {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT || 465),
    // secure=true → SMTPS (port 465). Set SMTP_SECURE=false for port 587 STARTTLS.
    secure: process.env.SMTP_SECURE !== "false",
    auth: { user, pass },
  });
}

/**
 * Returns a cached Nodemailer SMTP transporter for user-facing notifications.
 * Configured from SMTP_USER / SMTP_PASS. Returns null when not set.
 */
export function getMailTransporter(): Transporter | null {
  if (_transporter) return _transporter;

  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return null;

  _transporter = buildTransport(user, pass);
  return _transporter;
}

/**
 * Returns a cached Nodemailer SMTP transporter for developer alert emails.
 * Uses ALERT_SMTP_USER / ALERT_SMTP_PASS if set; falls back to the primary
 * transporter credentials when the alert address shares the same SMTP account.
 */
export function getAlertTransporter(): Transporter | null {
  if (_alertTransporter) return _alertTransporter;

  const user = process.env.ALERT_SMTP_USER ?? process.env.SMTP_USER;
  const pass = process.env.ALERT_SMTP_PASS ?? process.env.SMTP_PASS;
  if (!user || !pass) return null;

  const alertUser = process.env.ALERT_SMTP_USER;
  if (alertUser) {
    _alertTransporter = buildTransport(user, pass);
  } else {
    // Reuse the primary transporter — same SMTP credentials.
    _alertTransporter = getMailTransporter();
  }
  return _alertTransporter;
}

// ============================================================================
// Cloudflare Email Sending transport
// ============================================================================

/** Parses `Name <addr@x>` or a bare `addr@x` into the REST API's from object. */
export function parseAddress(value: string): { address: string; name?: string } {
  const match = value.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (match) {
    const name = match[1].trim();
    return name ? { address: match[2].trim(), name } : { address: match[2].trim() };
  }
  return { address: value.trim() };
}

interface CloudflareSendResponse {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result?: { delivered?: string[]; permanent_bounces?: string[]; queued?: string[] } | null;
}

async function sendViaCloudflare(from: string, opts: SendEmailOptions): Promise<void> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_EMAIL_API_TOKEN;
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`;

  const payload: Record<string, unknown> = {
    to: opts.to,
    from: parseAddress(from),
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
  };
  if (process.env.EMAIL_REPLY_TO) payload.reply_to = parseAddress(process.env.EMAIL_REPLY_TO);

  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  let data: CloudflareSendResponse | null = null;
  try {
    data = (await res.json()) as CloudflareSendResponse;
  } catch {
    // non-JSON body; handled below
  }

  if (!res.ok || !data?.success) {
    const detail = data?.errors?.map((e) => `${e.code}: ${e.message}`).join("; ") || `HTTP ${res.status}`;
    throw new Error(`Cloudflare Email Sending failed — ${detail}`);
  }
  const bounced = data.result?.permanent_bounces ?? [];
  if (bounced.length > 0) {
    throw new Error(`Cloudflare Email Sending: permanent bounce for ${bounced.join(", ")}`);
  }
}

// ============================================================================
// Public send API
// ============================================================================

export interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
  text: string;
}

type MailKind = "transactional" | "alert";

function fromFor(kind: MailKind): string {
  if (kind === "alert") {
    return process.env.ALERT_EMAIL_FROM ?? process.env.EMAIL_FROM ?? "GEM Alerts <devalert@example.com>";
  }
  return process.env.EMAIL_FROM || "GEM <noreply@example.com>";
}

/**
 * Sends an email through the configured provider and THROWS on failure.
 * Use this when the caller needs to surface the error (e.g. the developer
 * email-debug panel). Normal app code should use sendTransactionalEmail /
 * sendAlertEmail, which swallow errors.
 */
export async function deliverEmail(opts: SendEmailOptions, kind: MailKind = "transactional"): Promise<void> {
  const provider = getMailProvider();
  const from = fromFor(kind);

  if (provider === "cloudflare") {
    await sendViaCloudflare(from, opts);
    return;
  }
  if (provider === "smtp") {
    const transporter = kind === "alert" ? getAlertTransporter() : getMailTransporter();
    if (!transporter) throw new Error("SMTP transporter unavailable");
    await transporter.sendMail({ from, ...opts });
    return;
  }
  throw new Error("Email is not configured");
}

/**
 * Sends a user-facing transactional email (notifications, OTP, welcome, etc.)
 * from EMAIL_FROM (noreply@<domain>).
 *
 * - Swallows send errors so a transport failure never blocks an auth or
 *   notification flow.
 * - In non-production: always prints email details to stdout so developers can
 *   read OTP codes without a real inbox.
 *
 * Security: `opts` is always assembled from server-controlled code. No
 * user-supplied value is spread at the send call site, preventing
 * envelope-key injection.
 */
export async function sendTransactionalEmail(opts: SendEmailOptions): Promise<void> {
  if (isMailConfigured()) {
    try {
      await deliverEmail(opts, "transactional");
    } catch (err) {
      console.error("[mailer] send failed", {
        provider: getMailProvider(),
        to: opts.to,
        subject: opts.subject,
        error: (err as Error).message,
      });
    }
  } else {
    console.warn("[mailer] sendTransactionalEmail called but email is not configured");
  }

  if (process.env.NODE_ENV !== "production") {
    console.info("[mailer:dev]", { to: opts.to, subject: opts.subject, text: opts.text });
  }
}

/**
 * Sends a developer alert email (error reports, admin alerts, etc.)
 * from ALERT_EMAIL_FROM (devalert@<domain>), falling back to EMAIL_FROM.
 */
export async function sendAlertEmail(opts: SendEmailOptions): Promise<void> {
  if (!isMailConfigured()) {
    console.warn("[mailer] sendAlertEmail called but email is not configured");
    return;
  }
  try {
    await deliverEmail(opts, "alert");
  } catch (err) {
    console.error("[mailer] alert send failed", {
      provider: getMailProvider(),
      to: opts.to,
      subject: opts.subject,
      error: (err as Error).message,
    });
  }
}

/**
 * Verify mail connectivity. Call once at startup; logs result but never throws.
 */
export async function verifyMailTransporter(): Promise<void> {
  const provider = getMailProvider();
  if (provider === "none") {
    console.info("[mailer] email not configured — notification emails disabled");
    return;
  }
  if (provider === "cloudflare") {
    console.info("[mailer] using Cloudflare Email Sending (REST API)");
    return;
  }
  const transporter = getMailTransporter();
  if (!transporter) return;
  try {
    await transporter.verify();
    console.info("[mailer] SMTP connection verified OK");
  } catch (err) {
    console.error("[mailer] SMTP verify failed — emails will not be delivered:", (err as Error).message);
  }
}
