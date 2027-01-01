import type { ErrorEvent } from "@sentry/node";

const PRIVATE_HEADERS = ["authorization", "cookie", "x-forwarded-for", "x-real-ip", "cf-connecting-ip"];

/** Removes what could identify or sign in the person whose request failed, before it goes to Sentry. */
export function scrubErrorEvent(event: ErrorEvent): ErrorEvent {
  const { request } = event;
  if (request) {
    delete request.data;
    delete request.cookies;
    delete request.query_string;
    if (request.url) request.url = request.url.split("?")[0];
    for (const name of Object.keys(request.headers ?? {})) {
      if (PRIVATE_HEADERS.includes(name.toLowerCase())) delete request.headers![name];
    }
  }
  if (event.user) delete event.user.ip_address;
  return event;
}
