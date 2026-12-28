import { app } from "../app.js";
import { getWebLoginUrl } from "./links.js";
import { escapeHtml, sendTransactionalEmail } from "./mailer.js";

export function buildWelcomeEmail(name: string, webBase: string): { html: string; text: string } {
  const btn = (url: string, label: string) =>
    `<a href="${url}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">${label}</a>`;
  const h2 = (text: string) =>
    `<h3 style="margin:24px 0 6px 0;font-size:15px;color:#1e1b4b;">${text}</h3>`;
  const p = (text: string) =>
    `<p style="margin:0 0 8px 0;font-size:14px;line-height:1.6;color:#374151;">${text}</p>`;

  const html = `
    <div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;background:#fff;">
      <h2 style="margin:0 0 4px 0;font-size:22px;color:#1e1b4b;">Welcome to Gem, ${escapeHtml(name)}!</h2>
      ${p("Your account is verified and ready to go. Here's a quick guide to get you started.")}

      ${h2("1. Join or create a group")}
      ${p("GEM is built around groups — a private space for your friend circle. Tap <strong>Join a Group</strong> on your home screen and enter an invite code shared by a friend, or create your own group and invite people with a link or code.")}

      ${h2("2. Create an event")}
      ${p("Inside your group, go to the <strong>Events</strong> tab and tap the <strong>+</strong> button. Give the event a name, date, time, and location. Members can RSVP and chat directly on the event page.")}

      ${h2("3. Chat with your friends")}
      ${p("Each group has <strong>Channels</strong> — persistent chat rooms for different topics (e.g. #general, #planning). You can also chat directly on any event page. React to messages, reply inline, and pin important ones.")}

      ${h2("4. Share photos")}
      ${p("Attach photos to any event. Open an event, scroll to the Photos section, and upload from your device. Admins can create named albums from the group's Photos tab.")}

      <div style="margin:24px 0;">
        ${btn(`${webBase}/groups`, "Open GEM →")}
      </div>

      <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;" />

      <h3 style="margin:0 0 10px 0;font-size:13px;color:#6b7280;text-transform:uppercase;letter-spacing:0.05em;">Helpful links</h3>
      <table style="width:100%;border-collapse:collapse;">
        <tr>
          <td style="padding:6px 0;">
            <a href="${webBase}/help" style="color:#4f46e5;text-decoration:none;font-size:14px;">📖 Help center</a>
            <span style="font-size:13px;color:#9ca3af;"> — how-to guides and FAQs</span>
          </td>
        </tr>
        <tr>
          <td style="padding:6px 0;">
            <a href="${webBase}/updates" style="color:#4f46e5;text-decoration:none;font-size:14px;">✨ What's new</a>
            <span style="font-size:13px;color:#9ca3af;"> — latest features and updates</span>
          </td>
        </tr>
        <tr>
          <td style="padding:6px 0;">
            <a href="${webBase}/contact" style="color:#4f46e5;text-decoration:none;font-size:14px;">✉️ Contact us</a>
            <span style="font-size:13px;color:#9ca3af;"> — questions, bugs, or feedback</span>
          </td>
        </tr>
      </table>

      <p style="margin:24px 0 0 0;font-size:12px;color:#9ca3af;">
        You can also email us directly at <a href="mailto:help@gem.alenahan.net" style="color:#4f46e5;text-decoration:none;">help@gem.alenahan.net</a> any time.
      </p>
    </div>
  `;

  const text = [
    `Welcome to Gem, ${name}!`,
    `Your account is verified. Here's how to get started:`,
    ``,
    `1. Join or create a group`,
    `   Tap "Join a Group" and enter a friend's invite code, or create your own group at ${webBase}/groups.`,
    ``,
    `2. Create an event`,
    `   Open your group → Events tab → tap + to create an event. Friends can RSVP and chat on the event page.`,
    ``,
    `3. Chat with friends`,
    `   Use Channels for topic-based group chats, or chat directly on any event.`,
    ``,
    `4. Share photos`,
    `   Attach photos to events from the Photos section on any event page.`,
    ``,
    `Helpful links:`,
    `  Help center: ${webBase}/help`,
    `  What's new:  ${webBase}/updates`,
    `  Contact us:  ${webBase}/contact`,
    `  Email:       help@gem.alenahan.net`,
    ``,
    `See you in the app → ${webBase}`,
  ].join("\n");

  return { html, text };
}

export async function sendEmailCode(
  to: string,
  code: string,
  subject: string,
  body: string,
  options?: {
    actionUrl?: string;
    actionLabel?: string;
    actionText?: string;
  }
) {
  const loginUrl = options?.actionUrl ?? getWebLoginUrl();
  const actionLabel = options?.actionLabel ?? "Sign in to GEM";
  const actionText = options?.actionText ?? "Open GEM:";
  await sendTransactionalEmail({
    to,
    subject,
    html: `
      <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
        <h2 style="margin:0 0 12px 0;">GEM</h2>
        <p style="margin:0 0 20px 0;">${body}</p>
        <p style="font-size:2.2em;letter-spacing:0.35em;font-weight:700;margin:0 0 20px 0;">${code}</p>
        <p style="margin:0 0 16px 0;">
          <a href="${loginUrl}" style="display:inline-block;background:#4f46e5;color:#ffffff;padding:12px 20px;text-decoration:none;border-radius:8px;font-weight:600;">${actionLabel}</a>
        </p>
        <p style="color:#64748b;font-size:12px;margin:0;">This code expires in 10 minutes. If you did not request this, you can safely ignore this email.</p>
      </div>
    `,
    text: `${body}\n\nYour code: ${code}\n\n${actionText} ${loginUrl}\n\nThis code expires in 10 minutes.`,
  });
  if (process.env.NODE_ENV !== "production") {
    app.log.info({ to, code }, "[DEV] Email code");
  }
}
