/**
 * gem-help-forwarder — Cloudflare Email Worker for help@gem.alenahan.net.
 *
 * Email Routing rules forward to one destination; this worker fans each
 * incoming message out to every address in FORWARD_TO (comma-separated).
 * Every destination must be a verified address under
 * Email Routing > Destination addresses, or forward() throws.
 */
export default {
  /**
   * @param {ForwardableEmailMessage} message
   * @param {{ FORWARD_TO: string }} env
   */
  async email(message, env) {
    const destinations = env.FORWARD_TO.split(",").map((s) => s.trim()).filter(Boolean);
    const results = await Promise.allSettled(destinations.map((to) => message.forward(to)));

    const failed = results
      .map((r, i) => (r.status === "rejected" ? `${destinations[i]}: ${String(r.reason)}` : null))
      .filter(Boolean);
    if (failed.length > 0) console.error("[gem-help-forwarder] forward failed", { from: message.from, failed });

    // Only bounce if nobody received it.
    if (failed.length === destinations.length) {
      message.setReject("Temporary delivery failure — please try again later.");
    }
  },
};
